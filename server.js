
import 'dotenv/config';

import express from 'express';
import { gotScraping } from 'got-scraping';
import fs from 'node:fs/promises';

import hollywoodRoute from './routes/hollywood.js';
import matchRoute from './routes/match.js';

const app = express();

app.use(express.json());

app.use((req, res, next) => {
    console.log('📌', req.method, req.originalUrl);
    next();
});

app.get('/', (_, res) => {
    res.send('✅ Server alive');
});

// ============================================
// TEST FOTMOB PUBLIC MATCH PAGE
// Extract complete pageProps and save JSON file
// ============================================

app.get('/test-fotmob-page', async (req, res) => {
    const matchId = String(req.query.matchId || '5868084');

    if (!/^\d+$/.test(matchId)) {
        return res.status(400).json({
            error: 'Invalid match ID',
        });
    }

    const url = `https://www.fotmob.com/match/${matchId}`;

    console.log('\n🌍 FETCHING:', url);

    try {
        const response = await gotScraping.get(url, {
            headers: {
                accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'accept-language': 'en-US,en;q=0.9',
            },
            followRedirect: true,
            retry: {
                limit: 0,
            },
            timeout: {
                request: 30000,
            },
        });

        console.log('STATUS:', response.statusCode);
        console.log('HTML LENGTH:', response.body.length);

        if (response.statusCode !== 200) {
            return res.status(502).json({
                error: `FotMob returned HTTP ${response.statusCode}`,
            });
        }

        // Find Next.js data
        const match = response.body.match(
            /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
        );

        if (!match) {
            return res.status(502).json({
                error: 'FotMob NEXT_DATA not found',
                htmlPreview: response.body.slice(0, 1000),
            });
        }

        // Parse original Next.js data
        const nextData = JSON.parse(match[1]);

        const pageProps = nextData?.props?.pageProps;

        if (!pageProps) {
            return res.status(502).json({
                error: 'FotMob pageProps missing',
            });
        }

        // Keep every pageProps field.
        // Do not filter, rename or restructure anything.
        const output = {
            matchId,
            page: nextData.page,
            ...pageProps,
        };

        // Save complete response to JSON file
        const fileName = `fotmob-${matchId}.json`;

        await fs.writeFile(
            fileName,
            JSON.stringify(output, null, 2),
            'utf8'
        );

        console.log('\n✅ FOTMOB DATA SAVED');
        console.log('FILE:', fileName);
        console.log('MATCH ID:', matchId);
        console.log('PAGE:', nextData.page);
        console.log('TOTAL PAGE PROPS:', Object.keys(pageProps).length);
        console.log('PAGE PROPS KEYS:', Object.keys(pageProps));

        // Return the complete JSON response
        return res.json(output);

    } catch (error) {
        console.error('❌ FOTMOB ERROR:', error);

        return res.status(500).json({
            error: error.message,
        });
    }
});

// ============================================
// EXISTING ROUTES
// ============================================

app.use('/match', matchRoute);
app.use('/hollywood', hollywoodRoute);

const PORT = process.env.PORT || 8080;

app.listen(PORT, () => {
    console.log(`🚀 Running on port ${PORT}`);
});
