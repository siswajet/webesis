#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
dotenv.config();
const { chromium } = require('playwright');
const UserAgent = require('user-agents');
const { createClient } = require('@supabase/supabase-js');
const readline = require('readline');

// Initialize Supabase client
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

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
    // Tick all cookiescript checkboxes and click Save & Close (only on main page to avoid duplicates)
    // Tick all checkboxes for cookiescript
    let checkboxes = [];
    try {
        checkboxes = await page.$$('input[data-cookiescript="checkbox-input"]');
    } catch (e) {
        checkboxes = [];
    }
    if (checkboxes && checkboxes.length) {
        for (let i = 0; i < checkboxes.length; i++) {
            const cb = checkboxes[i];
            let checked = false;
            if (typeof cb.isChecked === 'function') {
                try {
                    checked = await cb.isChecked();
                } catch (e) { }
            }
            if (!checked) {
                // Try to get label text for identification
                let labelText = '';
                try {
                    const label = await cb.$('xpath=ancestor::label[1]');
                    if (label) {
                        labelText = await label.textContent();
                        labelText = labelText.trim();
                    }
                } catch (e) { }

                if (typeof cb.check === 'function') {
                    try { await cb.check(); } catch (e) { }
                }
                if (typeof cb.click === 'function') {
                    try { await cb.click(); } catch (e) { }
                }
                console.log(`Ticked cookiescript checkbox ${i + 1}${labelText ? ` (${labelText})` : ''}`);
                await page.waitForTimeout(100 + Math.random() * 150);
            }
        }
        await page.waitForTimeout(200 + Math.random() * 300);
    }
    // Click Save & Close button
    let saveBtn = null;
    try {
        saveBtn = await page.$('#cookiescript_save');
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
    const userAgentString = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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
    const context = await browser.newContext({
        userAgent: userAgentString,
        viewport: { width: 1280, height: 800 },
        javaScriptEnabled: true,
        ignoreHTTPSErrors: true,
        locale: 'en-US',
    });

    const page = await context.newPage();

    // Add stronger stealth-like initialization script
    await page.addInitScript(() => {
        // Remove webdriver flag
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });

        // Fake plugins and languages
        try {
            Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
            Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
            Object.defineProperty(navigator, 'platform', { get: () => 'Win32' });
            Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
            Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 });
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

        // Override navigator properties to appear more human
        Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 0 });
        Object.defineProperty(navigator, 'vendor', { get: () => 'Google Inc.' });
        Object.defineProperty(navigator, 'product', { get: () => 'Gecko' });
        Object.defineProperty(navigator, 'productSub', { get: () => '20030107' });
        Object.defineProperty(navigator, 'vendorSub', { get: () => '' });
        Object.defineProperty(navigator, 'cookieEnabled', { get: () => true });
        Object.defineProperty(navigator, 'onLine', { get: () => true });
    });

    // Set a realistic user agent and modern browser headers
    await page.setExtraHTTPHeaders({
        'accept-language': 'en-US,en;q=0.9',
        'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
        'upgrade-insecure-requests': '1',
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
        'sec-fetch-site': 'none',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-user': '?1',
        'sec-fetch-dest': 'document',
        'cache-control': 'max-age=0',
        'sec-purpose': 'prefetch'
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
            // Add random delay before navigation to appear more human
            await page.waitForTimeout(1000 + Math.random() * 2000);
            const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });

            if (resp) console.log('Response status:', resp.status());

            // If 403, try with different approach
            if (resp && resp.status() === 403) {
                console.log('403 Forbidden detected, trying alternative approach...');
                // Try reloading with different wait condition
                await page.reload({ waitUntil: 'networkidle', timeout: 45000 });
                const newResp = page.url().includes(url) ? { status: () => 200 } : null;
                if (newResp) console.log('Reload successful');
            }

            // Attempt Cloudflare bypass heuristics
            await bypassCloudflare(page);

            // small human interactions
            await humanMove(page);
            await page.mouse.wheel ? page.mouse.wheel(0, 100) : page.evaluate(() => window.scrollBy(0, 100));

            // Accept cookie dialogs if present (only once)
            await acceptCookies(page);
            await page.waitForTimeout(500 + Math.random() * 500);

            // Extract disciplines from tabs
            let disciplines = [];
            let disciplineCodes = [];
            try {
                const disciplineData = await page.evaluate(() => {
                    const tabs = document.querySelectorAll('ul.ranking-event-tabs li a');
                    const names = [];
                    const codes = [];
                    tabs.forEach(tab => {
                        const desktopSpan = tab.querySelector('span.ranking-tab-desktop');
                        const mobileSpan = tab.querySelector('span.ranking-tab-mobile');
                        if (desktopSpan) {
                            names.push(desktopSpan.textContent.trim());
                        }
                        if (mobileSpan) {
                            codes.push(mobileSpan.textContent.trim());
                        }
                    });
                    return { names, codes };
                });
                disciplines = disciplineData.names;
                disciplineCodes = disciplineData.codes;
                console.log('Found disciplines:', disciplines);
                console.log('Found discipline codes:', disciplineCodes);
            } catch (e) {
                console.log('Error extracting disciplines:', e.message);
            }

            // Parse RANKINGS array from .env
            const rankingsToScrape = JSON.parse(process.env.RANKINGS || '[]');
            console.log('Rankings to scrape:', rankingsToScrape);

            // Extract ranking types from dropdown
            let rankings = [];
            try {
                // Find and click the ranking dropdown to open it
                const rankingSelect = await page.$('.v-select__slot:has-text("BWF World Rankings"), .v-select__slot:has-text("Rankings")');
                if (rankingSelect) {
                    await page.waitForTimeout(300 + Math.random() * 400);
                    await rankingSelect.click();
                    console.log('Clicked ranking select dropdown');
                    await page.waitForTimeout(500 + Math.random() * 500);

                    // Extract all ranking options
                    const rankingOptions = await page.$$('[role="option"]');
                    for (const option of rankingOptions) {
                        const titleElement = await option.$('.v-list-item__title');
                        if (titleElement) {
                            const text = await titleElement.textContent();
                            if (text && text.trim()) {
                                rankings.push(text.trim());
                            }
                        }
                    }
                    console.log('Found ranking types:', rankings);
                } else {
                    console.log('Ranking select not found');
                }
            } catch (e) {
                console.log('Error extracting rankings:', e.message);
            }

            // Extract and select week options from dropdown
            let weeks = [];
            const selectedWeek = process.env.WEEK;
            try {
                // Find and click the week dropdown to open it
                const weekSelect = await page.$('.v-select__slot:has-text("Week"), .v-select__slot:has-text("2025")');
                if (weekSelect) {
                    await page.waitForTimeout(300 + Math.random() * 400);
                    await weekSelect.click();
                    console.log('Clicked week select dropdown');
                    await page.waitForTimeout(500 + Math.random() * 500);

                    // Extract all week options (filter out non-week options)
                    const weekOptions = await page.$$('[role="option"]');
                    for (const option of weekOptions) {
                        const titleElement = await option.$('.v-list-item__title');
                        if (titleElement) {
                            const text = await titleElement.textContent();
                            if (text && text.trim() && text.trim().startsWith('Week ')) {
                                weeks.push(text.trim());
                            }
                        }
                    }
                    console.log('Found week options:', weeks);

                    // Select the week from .env if specified
                    if (selectedWeek) {
                        let selectedOption = null;
                        for (const option of weekOptions) {
                            const titleElement = await option.$('.v-list-item__title');
                            if (titleElement) {
                                const text = await titleElement.textContent();
                                if (text && text.trim() === selectedWeek) {
                                    selectedOption = option;
                                    break;
                                }
                            }
                        }
                        if (selectedOption) {
                            await page.waitForTimeout(200 + Math.random() * 300);
                            await selectedOption.click();
                            console.log('Selected week:', selectedWeek);
                            await page.waitForTimeout(1000 + Math.random() * 1000); // Wait for page to load new content
                        } else {
                            console.log(`Specified week "${selectedWeek}" not found in options. Available:`, weeks);
                            // Close the dropdown
                            await page.keyboard.press('Escape');
                            await page.waitForTimeout(200 + Math.random() * 300);
                        }
                    } else {
                        console.log('No WEEK specified in .env, skipping selection');
                        // Close the dropdown
                        await page.keyboard.press('Escape');
                        await page.waitForTimeout(200 + Math.random() * 300);
                    }
                } else {
                    console.log('Week select not found');
                }
            } catch (e) {
                console.log('Error extracting/selecting weeks:', e.message);
            }

            // Parse DISCIPLINES array from .env
            const disciplinesToScrape = JSON.parse(process.env.DISCIPLINES || '[]');
            console.log('Disciplines to scrape:', disciplinesToScrape);

            let allTableData = { headers: [], data: [] };

            // Loop through each ranking in the array
            for (const rankingName of rankingsToScrape) {
                console.log(`Processing ranking: ${rankingName}`);
                let activeRankingName = rankingName;
                let activeRankingIndex = rankings.indexOf(rankingName);
                if (activeRankingIndex === -1) {
                    console.log(`Ranking "${rankingName}" not found in available options, skipping`);
                    continue;
                }

                // Select the ranking
                try {
                    const rankingSelect = await page.$('.v-select__slot:has-text("BWF World Rankings"), .v-select__slot:has-text("Rankings")');
                    if (rankingSelect) {
                        await page.waitForTimeout(300 + Math.random() * 400);
                        await rankingSelect.click();
                        console.log('Clicked ranking select dropdown');
                        await page.waitForTimeout(500 + Math.random() * 500);

                        // Find and click the specific ranking option
                        const rankingOptions = await page.$$('[role="option"]');
                        let selectedOption = null;
                        for (const option of rankingOptions) {
                            const titleElement = await option.$('.v-list-item__title');
                            if (titleElement) {
                                const text = await titleElement.textContent();
                                if (text && text.trim() === rankingName) {
                                    selectedOption = option;
                                    break;
                                }
                            }
                        }
                        if (selectedOption) {
                            await page.waitForTimeout(200 + Math.random() * 300);
                            await selectedOption.click();
                            console.log('Selected ranking:', rankingName);
                            await page.waitForTimeout(1000 + Math.random() * 1000); // Wait for page to load new content
                        } else {
                            console.log(`Ranking "${rankingName}" not found in dropdown options`);
                            continue;
                        }
                    } else {
                        console.log('Ranking select not found');
                        continue;
                    }
                } catch (e) {
                    console.log('Error selecting ranking:', e.message);
                    continue;
                }

                // Re-select the week to ensure consistency for this ranking
                if (selectedWeek) {
                    try {
                        // Find and click the week dropdown
                        const weekSelect = await page.$('.v-select__slot:has-text("Week"), .v-select__slot:has-text("2025")');
                        if (weekSelect) {
                            await page.waitForTimeout(300 + Math.random() * 400);
                            await weekSelect.click();
                            console.log('Re-clicking week select dropdown for ranking:', rankingName);
                            await page.waitForTimeout(500 + Math.random() * 500);

                            // Find and click the specific week option
                            const weekOptions = await page.$$('[role="option"]');
                            let selectedOption = null;
                            for (const option of weekOptions) {
                                const titleElement = await option.$('.v-list-item__title');
                                if (titleElement) {
                                    const text = await titleElement.textContent();
                                    if (text && text.trim() === selectedWeek) {
                                        selectedOption = option;
                                        break;
                                    }
                                }
                            }
                            if (selectedOption) {
                                await page.waitForTimeout(200 + Math.random() * 300);
                                await selectedOption.click();
                                console.log('Re-selected week:', selectedWeek, 'for ranking:', rankingName);
                                await page.waitForTimeout(1000 + Math.random() * 1000); // Wait for page to load new content
                            } else {
                                console.log(`Week "${selectedWeek}" not found when re-selecting for ranking:`, rankingName);
                            }
                        } else {
                            console.log('Week select not found when re-selecting for ranking:', rankingName);
                        }
                    } catch (e) {
                        console.log('Error re-selecting week for ranking:', rankingName, e.message);
                    }
                }

                // Select per page value from .env after ranking selection - ensure 100 rows
                const perPageValue = process.env.PERPAGE || '100';
                console.log(`Setting per page to: ${perPageValue}`);
                try {
                    // Try multiple selectors to find the per page dropdown
                    let perPageSelect = await page.$('.select.perpage .v-select__slot') ||
                        await page.$('.v-select.perpage .v-select__slot') ||
                        await page.$('[data-testid="per-page-select"] .v-select__slot') ||
                        await page.$('.perpage-select .v-select__slot');

                    if (!perPageSelect) {
                        // Alternative approach: look for any select with 100 option
                        const allSelects = await page.$$('.v-select__slot');
                        for (const select of allSelects) {
                            const text = await select.textContent();
                            if (text && (text.includes('100') || text.includes('per page') || text.includes('rows'))) {
                                perPageSelect = select;
                                break;
                            }
                        }
                    }

                    if (perPageSelect) {
                        await page.waitForTimeout(500 + Math.random() * 500);
                        await perPageSelect.click();
                        console.log('Clicked per page select dropdown');
                        await page.waitForTimeout(500 + Math.random() * 500);

                        // Wait for the listbox to appear and click the option from .env
                        await page.waitForSelector('[role="option"]', { timeout: 5000 }).catch(() => { });

                        const optionSelector = `[role="option"]:has-text("${perPageValue}")`;
                        const optionElement = await page.$(optionSelector);
                        if (optionElement) {
                            await page.waitForTimeout(200 + Math.random() * 300);
                            await optionElement.click();
                            console.log(`Selected ${perPageValue} per page`);
                            await page.waitForTimeout(1000 + Math.random() * 1000); // Wait longer for data to load
                        } else {
                            // Try to find by text content containing the number
                            const options = await page.$$('[role="option"]');
                            for (const option of options) {
                                const text = await option.textContent();
                                if (text && text.trim() === perPageValue) {
                                    await option.click();
                                    console.log(`Selected ${perPageValue} per page (alternative method)`);
                                    await page.waitForTimeout(1000 + Math.random() * 1000);
                                    break;
                                }
                            }
                        }
                    } else {
                        console.log('Per page select not found, trying alternative approach...');
                        // Fallback: look for any select dropdown and try to set it
                        const allSelects = await page.$$('.v-select');
                        for (const select of allSelects) {
                            try {
                                const slot = await select.$('.v-select__slot');
                                if (slot) {
                                    await slot.click();
                                    await page.waitForTimeout(500);
                                    const options = await page.$$('[role="option"]');
                                    for (const option of options) {
                                        const text = await option.textContent();
                                        if (text && text.trim() === perPageValue) {
                                            await option.click();
                                            console.log(`Selected ${perPageValue} per page (fallback method)`);
                                            await page.waitForTimeout(1000 + Math.random() * 1000);
                                            break;
                                        }
                                    }
                                    break; // Only try first valid select
                                }
                            } catch (e) {
                                continue; // Try next select
                            }
                        }
                    }
                } catch (e) {
                    console.log('Error selecting per page:', e.message);
                }

                // Loop through each discipline in the array for this ranking
                for (const disciplineName of disciplinesToScrape) {
                    try {
                        console.log(`Processing discipline: ${disciplineName}`);
                        // Find the discipline tab
                        const disciplineTab = await page.$(`ul.ranking-event-tabs li a span.ranking-tab-desktop:has-text("${disciplineName}")`);
                        if (disciplineTab) {
                            const link = await disciplineTab.$('xpath=ancestor::a');
                            if (link) {
                                await page.waitForTimeout(300 + Math.random() * 400);
                                await link.click();
                                console.log('Clicked discipline tab:', disciplineName);
                                await page.waitForTimeout(1000 + Math.random() * 1000); // Wait for table to load

                                // Per page selection is now done after ranking selection, so this section is removed

                                // Get discipline code
                                const disciplineIndex = disciplines.indexOf(disciplineName);
                                const disciplineCode = disciplineCodes[disciplineIndex] || '';

                                // Extract table data for this discipline
                                const tableData = await page.evaluate(({ disciplineCode, rankingIndex }) => {
                                    // Extract the selected week from the page
                                    let selectedWeek = 'Unknown';
                                    const weekSlots = document.querySelectorAll('.v-select__slot');
                                    for (let slot of weekSlots) {
                                        if (slot.textContent.includes('Week')) {
                                            const selection = slot.querySelector('.v-select__selection');
                                            if (selection) {
                                                selectedWeek = selection.textContent.trim();
                                                break;
                                            }
                                        }
                                    }

                                    const table = document.querySelector('#table_id');
                                    if (!table) return null;

                                    const headers = [];
                                    const headerCells = table.querySelectorAll('thead tr th');
                                    headerCells.forEach(cell => {
                                        headers.push(cell.textContent.trim());
                                    });
                                    const hasTournamentsColumn = headers.includes('TOURNAMENTS');

                                    // Create a new header array for processing that includes TOURNAMENTS
                                    const processingHeaders = [...headers];
                                    if (!hasTournamentsColumn) {
                                        processingHeaders.splice(3, 0, 'TOURNAMENTS'); // Insert before POINTS
                                    }

                                    const rows = [];
                                    const bodyRows = table.querySelectorAll('tbody tr');
                                    bodyRows.forEach(row => {
                                        const cells = row.querySelectorAll('td');
                                        const rowData = {};
                                        cells.forEach((cell, index) => {
                                            const header = processingHeaders[index] || `col_${index}`;
                                            if (header === 'RANK') {
                                                // Special extraction for RANK column - break down into separate fields
                                                const rankWrapper = cell.querySelector('.col-rank-wrapper');
                                                if (rankWrapper) {
                                                    const rankValue = rankWrapper.querySelector('.rank-value')?.textContent.trim() || '';
                                                    const changeSpan = rankWrapper.querySelector('.ranking-change');
                                                    let rank_change = 0;
                                                    let change_value = 0;
                                                    if (changeSpan) {
                                                        const style = changeSpan.getAttribute('style') || '';
                                                        if (style.includes('color: green')) {
                                                            rank_change = 1;
                                                        } else if (style.includes('color: red')) {
                                                            rank_change = -1;
                                                        } else {
                                                            rank_change = 0;
                                                        }
                                                        const changeText = changeSpan.textContent.trim();
                                                        const match = changeText.match(/(\d+)/);
                                                        if (match) {
                                                            change_value = parseInt(match[1], 10);
                                                        }
                                                    }
                                                    // Store as separate columns
                                                    rowData.rank = parseInt(rankValue, 10) || 0;
                                                    rowData.rank_change = rank_change;
                                                    rowData.change_value = change_value;
                                                } else {
                                                    // Fallback to original text
                                                    rowData.rank = cell.textContent.trim();
                                                    rowData.rank_change = 0;
                                                    rowData.change_value = 0;
                                                }
                                            } else if (header === 'NAME') {
                                                // Extract player 1 and player 2 names separately
                                                const playerDiv = cell.querySelector('.player');
                                                if (playerDiv) {
                                                    const playerSpans = playerDiv.querySelectorAll('span > a > span');

                                                    if (playerSpans.length === 1) {
                                                        // Singles player
                                                        const player1Span = playerSpans[0];
                                                        const player1Name2 = player1Span.querySelector('.name-2')?.textContent.trim() || '';
                                                        const player1Name1 = player1Span.querySelector('.name-1')?.textContent.trim() || '';
                                                        rowData.player1_name = `${player1Name2} ${player1Name1}`.trim();
                                                        rowData.player2_name = ''; // No second player
                                                    } else if (playerSpans.length >= 2) {
                                                        // Doubles players
                                                        // Player 1
                                                        const player1Span = playerSpans[0];
                                                        const player1Name2 = player1Span.querySelector('.name-2')?.textContent.trim() || '';
                                                        const player1Name1 = player1Span.querySelector('.name-1')?.textContent.trim() || '';
                                                        rowData.player1_name = `${player1Name2} ${player1Name1}`.trim();

                                                        // Player 2
                                                        const player2Span = playerSpans[1];
                                                        const player2Name2 = player2Span.querySelector('.name-2')?.textContent.trim() || '';
                                                        const player2Name1 = player2Span.querySelector('.name-1')?.textContent.trim() || '';
                                                        rowData.player2_name = `${player2Name2} ${player2Name1}`.trim();
                                                    } else {
                                                        // Fallback if structure is different
                                                        rowData.player1_name = '';
                                                        rowData.player2_name = '';
                                                    }
                                                } else {
                                                    // Fallback to text content if selectors not found
                                                    const fullName = cell.textContent.trim();
                                                    const nameParts = fullName.split(' ');
                                                    if (nameParts.length >= 2) {
                                                        rowData.player1_name = nameParts.slice(0, -1).join(' ');
                                                        rowData.player2_name = nameParts[nameParts.length - 1];
                                                    } else {
                                                        rowData.player1_name = fullName;
                                                        rowData.player2_name = '';
                                                    }
                                                }
                                            } else if (header === 'NATION') {
                                                // Extract nation from img title attribute
                                                const img = cell.querySelector('img');
                                                rowData.nationality1 = img ? img.getAttribute('title') || '' : '';
                                                rowData.nationality2 = '';
                                            } else if (header === 'POINTS') {
                                                if (hasTournamentsColumn) {
                                                    // Convert POINTS to number, removing commas
                                                    const pointsText = cell.textContent.trim().replace(/,/g, '');
                                                    rowData[header] = parseInt(pointsText, 10) || 0;
                                                }
                                            } else if (header === 'TOURNAMENTS') {
                                                if (hasTournamentsColumn) {
                                                    // Convert TOURNAMENTS to number
                                                    const tournamentsText = cell.textContent.trim();
                                                    rowData[header] = parseInt(tournamentsText, 10) || 0;
                                                } else {
                                                    // This cell is actually POINTS, and TOURNAMENTS should be 0
                                                    rowData['TOURNAMENTS'] = 0;
                                                    const pointsText = cell.textContent.trim().replace(/,/g, '');
                                                    rowData['POINTS'] = parseInt(pointsText, 10) || 0;
                                                }
                                            } else {
                                                // Extract text content, removing any nested elements
                                                rowData[header] = cell.textContent.trim();
                                            }
                                        });
                                        // Extract week number and date separately
                                        const weekMatch = selectedWeek.match(/^Week (\d+)/);
                                        rowData.week = weekMatch ? parseInt(weekMatch[1], 10) : 0;
                                        // Extract date part from selectedWeek, e.g., "Week 43 (2025-10-21)" -> "2025-10-21"
                                        const dateMatch = selectedWeek.match(/\((\d{4}-\d{2}-\d{2})\)/);
                                        rowData.week_date = dateMatch ? dateMatch[1] : '';
                                        rowData.category = disciplineCode;
                                        rowData.rank_category = rankingIndex;

                                        const lowerCaseRowData = {};
                                        for (const key in rowData) {
                                            lowerCaseRowData[key.toLowerCase()] = rowData[key];
                                        }
                                        rows.push(lowerCaseRowData);
                                    });

                                    processingHeaders.push('category', 'rank_category');

                                    return {
                                        headers: processingHeaders.map(h => h.toLowerCase()),
                                        data: rows
                                    };
                                }, { disciplineCode, rankingIndex: activeRankingIndex });

                                if (tableData) {
                                    if (allTableData.headers.length === 0) {
                                        allTableData.headers = tableData.headers;
                                    }
                                    allTableData.data.push(...tableData.data);
                                    console.log(`Extracted ${tableData.data.length} records for ${disciplineName}`);
                                } else {
                                    console.log(`No table data found for ${disciplineName}`);
                                }
                            } else {
                                console.log(`Link not found for discipline "${disciplineName}"`);
                            }
                        } else {
                            console.log(`Discipline tab "${disciplineName}" not found`);
                        }
                    } catch (e) {
                        console.log(`Error processing discipline "${disciplineName}":`, e.message);
                    }
                } // End ranking loop
            }

            let activeDisciplineName = disciplinesToScrape.length > 0 ? disciplinesToScrape.join(', ') : '';
            let activeDisciplineCode = disciplinesToScrape.length > 0 ? disciplinesToScrape[0] : ''; // For backward compatibility

            // Save rankings, weeks, and disciplines to JSON file based on environment settings
            const saveRanking = (process.env.SAVE_RANKING || 'true') === 'true';
            const saveWeek = (process.env.SAVE_WEEK || 'true') === 'true';
            const saveDiscipline = (process.env.SAVE_DISCIPLINE || 'true') === 'true';

            const dataPath = path.resolve(process.cwd(), 'daftar.json');
            let existingData = {};
            if (fs.existsSync(dataPath)) {
                try {
                    existingData = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
                } catch (e) {
                    console.log('Failed to read existing daftar.json, starting fresh');
                }
            }

            const dataToSave = { ...existingData };
            if (saveRanking && rankings.length > 0) dataToSave.ranking = rankings;
            if (saveWeek && weeks.length > 0) dataToSave.week = weeks;
            if (saveDiscipline && disciplines.length > 0) dataToSave.discipline = disciplines;
            if (saveDiscipline && disciplineCodes.length > 0) dataToSave.discipline_code = disciplineCodes;

            if (Object.keys(dataToSave).length > 0) {
                fs.writeFileSync(dataPath, JSON.stringify(dataToSave, null, 2), 'utf8');
                console.log('Saved data to', dataPath);
            }

            // Save week data to bwf_weeks.json for each ranking
            if (weeks.length > 0) {
                const weekDataPath = path.resolve(process.cwd(), 'bwf_weeks.json');
                // Find the highest week number to mark as current
                let maxWeekNumber = 0;
                weeks.forEach(week => {
                    const weekMatch = week.match(/^Week (\d+)/);
                    const weekNumber = weekMatch ? parseInt(weekMatch[1], 10) : 0;
                    if (weekNumber > maxWeekNumber) {
                        maxWeekNumber = weekNumber;
                    }
                });

                // Collect week data for all rankings
                let allWeekData = [];
                for (let rankingIndex = 0; rankingIndex < rankingsToScrape.length; rankingIndex++) {
                    const rankingName = rankingsToScrape[rankingIndex];
                    if (rankings.includes(rankingName)) {
                        const weekData = weeks.map((week) => {
                            const weekMatch = week.match(/^Week (\d+)/);
                            const dateMatch = week.match(/\((\d{4}-\d{2}-\d{2})\)/);
                            const weekNumber = weekMatch ? parseInt(weekMatch[1], 10) : 0;
                            return {
                                week: weekNumber,
                                week_date: dateMatch ? dateMatch[1] : '',
                                rank_category: rankingIndex,
                                is_current: weekNumber === maxWeekNumber
                            };
                        });
                        allWeekData.push(...weekData);
                    }
                }

                fs.writeFileSync(weekDataPath, JSON.stringify(allWeekData, null, 2), 'utf8');
                console.log('Saved week data for all rankings to', weekDataPath);
            }

            // Per page selection is now done after first discipline click, so this section is removed

            // final wait for dynamic content
            await page.waitForTimeout(2000 + Math.random() * 2000);

            const html = await page.content();

            // Determine activeRankingIndex for filename
            let activeRankingIndex = 0;
            try {
                const daftarPath = path.resolve(process.cwd(), 'daftar.json');
                if (fs.existsSync(daftarPath)) {
                    const daftarData = JSON.parse(fs.readFileSync(daftarPath, 'utf8'));
                    if (daftarData.ranking && rankingsToScrape.length > 0) {
                        const currentRankingName = rankingsToScrape[0]; // Use first ranking from env
                        activeRankingIndex = daftarData.ranking.indexOf(currentRankingName);
                        if (activeRankingIndex === -1) activeRankingIndex = 0;
                    }
                }
            } catch (e) {
                // Ignore errors, use default
            }

            // Save output with activeRankingIndex suffix
            const outPath = path.resolve(process.cwd(), `scraped_${activeRankingIndex}.html`);
            fs.writeFileSync(outPath, html, 'utf8');
            console.log('Saved page HTML to', outPath);

            if (allTableData.data.length > 0) {
                const jsonPath = path.resolve(process.cwd(), 'ranking_data.json');
                fs.writeFileSync(jsonPath, JSON.stringify(allTableData, null, 2), 'utf8');
                console.log(`Saved combined ranking data for ${disciplinesToScrape.length} disciplines to`, jsonPath);
                console.log(`Total records: ${allTableData.data.length}`);
            } else {
                console.log('No table data found for any discipline');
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

    // Display selected info before starting
    const weekNumber = process.env.WEEK ? process.env.WEEK.match(/^Week (\d+)/)?.[1] : 'Unknown';
    const weekDate = process.env.WEEK ? process.env.WEEK.match(/\((\d{4}-\d{2}-\d{2})\)/)?.[1] : 'Unknown';
    const activeDisciplineCode = process.env.DISCIPLINE || 'Unknown';
    const activeRankingName = process.env.RANKING || 'Unknown';

    // Determine rank category index from daftar.json if available
    let activeRankingIndex = 0;
    try {
        const daftarPath = path.resolve(process.cwd(), 'daftar.json');
        if (fs.existsSync(daftarPath)) {
            const daftarData = JSON.parse(fs.readFileSync(daftarPath, 'utf8'));
            if (daftarData.ranking && activeRankingName !== 'Unknown') {
                activeRankingIndex = daftarData.ranking.indexOf(activeRankingName);
                if (activeRankingIndex === -1) activeRankingIndex = 0;
            }
        }
    } catch (e) {
        // Ignore errors, use default
    }

    console.log('--- Web Scraper Started ---');
    console.log('Target URL:', url);
    console.log('\n=== Info Data yang Akan Disimpan ===');
    console.log(`Category: ${activeDisciplineCode}`);
    console.log(`Rank Category: ${activeRankingIndex}`);
    console.log(`Rank Name: ${activeRankingName}`);
    console.log(`Week: ${weekNumber}`);
    console.log(`Week Date: ${weekDate}`);
    console.log('=====================================\n');

    // Ask user if they want to save to database before starting
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });

    rl.question('Apakah data mau disimpan ke database? (Y/n): ', async (answer) => {
        rl.close();

        const shouldSave = answer.toLowerCase() === 'y' || answer.toLowerCase() === '' || answer === '';

        console.log('Starting scraping...');
        scrape(url).then(async (res) => {
            if (res.success) {
                console.log('--- Scraping finished successfully ---');
                console.log('HTML saved to scraped.html');

                // Read the saved JSON data
                const jsonPath = path.resolve(process.cwd(), 'ranking_data.json');
                let tableData = null;
                try {
                    tableData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
                } catch (e) {
                    console.error('Failed to read ranking_data.json:', e.message);
                    process.exit(1);
                }

                if (tableData && tableData.data) {
                    console.log(`Total Records: ${tableData.data.length}`);

                    if (shouldSave) {
                        // Get the actual values from the data
                        const firstRow = tableData.data[0];
                        const actualCategory = firstRow.category;
                        const actualRankCategory = firstRow.rank_category;
                        const actualWeekDate = firstRow.week_date;

                        console.log(`Actual Category: ${actualCategory}`);
                        console.log(`Actual Rank Category: ${actualRankCategory}`);
                        console.log(`Actual Week Date: ${actualWeekDate}`);

                        // Save to Supabase
                        try {
                            // Get unique rank categories from the data
                            const uniqueRankCategories = [...new Set(tableData.data.map(row => row.rank_category))];

                            for (const rankCategory of uniqueRankCategories) {
                                console.log('Deleting existing records for week_date:', actualWeekDate, 'and rank_category:', rankCategory);
                                // Delete existing records first based on week_date and rank_category
                                const { error: deleteError } = await supabase
                                    .from('bwf_rankings')
                                    .delete()
                                    .eq('week_date', actualWeekDate)
                                    .eq('rank_category', rankCategory);

                                if (deleteError) {
                                    console.error('Error deleting existing records:', deleteError);
                                } else {
                                    console.log('Deleted existing records for week_date:', actualWeekDate, 'and rank_category:', rankCategory);
                                }
                            }

                            console.log('Saving data to bwf_rankings...');
                            // Remove breakdown field from data before saving
                            const dataToSave = tableData.data.map(row => {
                                const { breakdown, ...rest } = row;
                                return rest;
                            });

                            // Insert new data
                            const { data, error } = await supabase
                                .from('bwf_rankings')
                                .insert(dataToSave);

                            if (error) {
                                console.error('Error saving to Supabase:', error);
                            } else {
                                console.log(`Successfully saved ${data ? data.length : 'unknown number of'} records to bwf_rankings`);
                            }

                            // Save bwf_weeks data to Supabase
                            const bwfWeeksPath = path.resolve(process.cwd(), 'bwf_weeks.json');
                            if (fs.existsSync(bwfWeeksPath)) {
                                const bwfWeeksData = JSON.parse(fs.readFileSync(bwfWeeksPath, 'utf8'));
                                const { data: bwfWeeksInsertData, error: bwfWeeksError } = await supabase
                                    .from('bwf_weeks')
                                    .upsert(bwfWeeksData, {
                                        onConflict: ['rank_category', 'week_date']
                                    });

                                if (bwfWeeksError) {
                                    console.error('Error saving bwf_weeks data to Supabase:', bwfWeeksError);
                                } else {
                                    console.log(`Successfully saved ${bwfWeeksInsertData ? bwfWeeksInsertData.length : 'unknown number of'} bwf_weeks records to Supabase`);
                                }
                            }

                        } catch (err) {
                            console.error('Failed to save to Supabase:', err.message);
                        }
                    } else {
                        console.log('Data tidak disimpan ke database');
                    }
                } else {
                    console.log('No table data found in ranking_data.json');
                }
            } else {
                console.error('--- Scraping failed ---');
                if (res.error) console.error(res.error);
                process.exit(1);
            }
        });
    });
}

module.exports = { scrape };
