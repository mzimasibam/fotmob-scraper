import express from 'express';
import { fetchFotMobMatches } from '../services/fotmob-matches-browser.js';

const router = express.Router();

router.get('/', async (req, res) => {
    const date = String(req.query.date || '');
    const timezone = String(
        req.query.timezone || 'Africa/Johannesburg'
    );
    const ccode3 = String(req.query.ccode3 || 'ZAF');
    const includeNextDayLateNight =
        req.query.includeNextDayLateNight !== 'false';

    if (!/^\d{8}$/.test(date)) {
        return res.status(400).json({
            success: false,
            error: 'Date must use YYYYMMDD format',
        });
    }

    try {
        console.log(`⚽ Fetching FotMob matches for ${date}`);

        const result = await fetchFotMobMatches({
            date,
            timezone,
            ccode3,
            includeNextDayLateNight,
        });

        console.log('✅ Leagues:', result.totalLeagues);
        console.log('✅ Matches:', result.totalMatches);

        return res.json({
            success: true,
            requestedDate: date,
            timezone,
            ...result,
        });
    } catch (error) {
        console.error('❌ MATCHES ERROR:', error.message);

        return res.status(502).json({
            success: false,
            error: error.message,
        });
    }
});

export default router;