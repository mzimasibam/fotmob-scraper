
import express from 'express';
import fs from 'node:fs/promises';

import { fetchFotMobPage } from '../services/fotmob-http.js';

const router = express.Router();

router.get('/', async (req, res) => {
    const matchId = String(req.query.matchId || '5868084');

    if (!/^\d+$/.test(matchId)) {
        return res.status(400).json({
            error: 'Invalid match ID',
        });
    }

    const url = `https://www.fotmob.com/match/${matchId}`;

    console.log('\n🌍 FETCHING MATCH PAGE:', url);

    try {
        const { page, pageProps } = await fetchFotMobPage(url);

        const output = {
            matchId,
            page,
            ...pageProps,
        };

        const fileName = `fotmob-${matchId}.json`;

        await fs.writeFile(
            fileName,
            JSON.stringify(output, null, 2),
            'utf8'
        );

        console.log('\n✅ MATCH DATA SAVED');
        console.log('FILE:', fileName);
        console.log('MATCH ID:', matchId);
        console.log('PAGE:', page);
        console.log('PAGE PROPS KEYS:', Object.keys(pageProps));

        return res.json(output);

    } catch (error) {
        console.error('❌ FOTMOB MATCH ERROR:', error);

        return res.status(502).json({
            error: error.message,
            matchId,
        });
    }
});

export default router;