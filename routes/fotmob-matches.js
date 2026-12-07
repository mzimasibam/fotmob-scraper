
import express from 'express';
import fs from 'node:fs/promises';

import {
    fetchFotMobPage,
} from '../services/fotmob-http.js';

const router = express.Router();

const MATCHES_PAGE = 'https://www.fotmob.com/';

function getTodayDate(timezone) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());

    const values = Object.fromEntries(
        parts.map(part => [part.type, part.value])
    );

    return `${values.year}${values.month}${values.day}`;
}

function parseBoolean(value, defaultValue = true) {
    if (value === undefined) {
        return defaultValue;
    }

    return String(value).toLowerCase() === 'true';
}

router.get('/', async (req, res) => {
    const timezone = String(
        req.query.timezone || 'Africa/Johannesburg'
    );

    const ccode3 = String(
        req.query.ccode3 || 'ZAF'
    );

    const date = String(
        req.query.date || getTodayDate(timezone)
    );

    const includeNextDayLateNight = parseBoolean(
        req.query.includeNextDayLateNight
    );

    // Validate date.
    if (!/^\d{8}$/.test(date)) {
        return res.status(400).json({
            success: false,
            error: 'Invalid date format. Use YYYYMMDD.',
        });
    }

    // Validate timezone.
    try {
        new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
        });
    } catch {
        return res.status(400).json({
            success: false,
            error: 'Invalid timezone.',
            timezone,
        });
    }

    console.log('\n⚽ FETCHING FOTMOB MATCHES');
    console.log('📅 DATE:', date);
    console.log('🌍 TIMEZONE:', timezone);
    console.log('🏳️ COUNTRY:', ccode3);
    console.log('🌙 NEXT DAY MATCHES:', includeNextDayLateNight);

    try {
        // First test the homepage without query parameters.
        const url = MATCHES_PAGE;

        console.log('🌍 MATCHES PAGE URL:', url);

        // Use the same working method as the team scraper.
        const { page, pageProps } = await fetchFotMobPage(url);

        console.log('\n========== FOTMOB MATCHES DATA ==========');
        console.log('PAGE:', page);
        console.log('PAGE PROPS KEYS:', Object.keys(pageProps));

        console.log(
            'PAGE PROPS:',
            JSON.stringify(pageProps, null, 2).slice(0, 5000)
        );

        console.log('=========================================\n');

        // Save the complete response for inspection.
        const output = {
            requestedDate: date,
            timezone,
            ccode3,
            includeNextDayLateNight,
            sourceUrl: url,
            page,
            ...pageProps,
        };

        const fileName = `fotmob-matches-${date}.json`;

        await fs.writeFile(
            fileName,
            JSON.stringify(output, null, 2),
            'utf8'
        );

        console.log('✅ MATCHES DATA SAVED');
        console.log('FILE:', fileName);

        return res.json({
            success: true,
            requestedDate: date,
            timezone,
            ccode3,
            includeNextDayLateNight,
            page,
            ...pageProps,
        });

    } catch (error) {
        console.error('\n❌ FOTMOB MATCHES ERROR:', error);

        return res.status(502).json({
            success: false,
            error: error.message,
            requestedDate: date,
        });
    }
});

export default router;
