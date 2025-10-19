#!/usr/bin/env node
/*
  Compatibility shim: scrape.js is deprecated and now delegates to rank.js.
  This keeps backward compatibility for scripts that still call src/scrape.js.
*/
console.warn('DEPRECATED: src/scrape.js is deprecated. Please use src/rank.js instead.');
const minimist = require('minimist');
const argv = minimist(process.argv.slice(2));
const rank = require('./rank');

if (require.main === module) {
    const url = argv.url || process.env.TARGET_URL;
    if (!url) {
        console.error('Usage: node src/rank.js --url="https://example.com"');
        process.exit(2);
    }

    rank.scrape(url).then(res => {
        if (!res.success) process.exit(1);
    });
}

module.exports = rank;
