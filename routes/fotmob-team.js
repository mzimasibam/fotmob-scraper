import express from 'express';
import fs from 'node:fs/promises';

import {
    fetchFotMobPage,
    fetchFotMobXml,
} from '../services/fotmob-http.js';

const router = express.Router();

const TEAM_SITEMAP_URL =
    'https://www.fotmob.com/sitemap/en-GB/teams.xml';

// Cache the sitemap in memory to avoid downloading it for every team.
let teamSitemapCache = null;
let teamSitemapFetchedAt = 0;

const SITEMAP_CACHE_MS = 6 * 60 * 60 * 1000;

async function getTeamSitemap() {
    const now = Date.now();

    if (
        teamSitemapCache &&
        now - teamSitemapFetchedAt < SITEMAP_CACHE_MS
    ) {
        return teamSitemapCache;
    }

    console.log('🌍 FETCHING FOTMOB TEAM SITEMAP');

    const xml = await fetchFotMobXml(TEAM_SITEMAP_URL);

    teamSitemapCache = xml;
    teamSitemapFetchedAt = now;

    return xml;
}

async function resolveTeamUrl(teamId, slug) {
    const baseUrl = 'https://www.fotmob.com';

    // 1. Use the supplied slug if available.
    if (slug) {
        return `${baseUrl}/en-GB/teams/${teamId}/overview/${encodeURIComponent(slug)}`;
    }

    // 2. Try the sitemap.
    try {
        const xml = await getTeamSitemap();

        const locations = [
            ...xml.matchAll(/<loc>\s*(.*?)\s*<\/loc>/gi),
        ];

        for (const location of locations) {
            const teamUrl = location[1];

            try {
                const parsedUrl = new URL(teamUrl);

                const match = parsedUrl.pathname.match(
                    /^\/(?:en-GB|en)\/teams\/(\d+)(?:\/overview\/([^/]+))?\/?$/
                );

                if (match && match[1] === teamId) {
                    console.log('✅ TEAM FOUND IN SITEMAP:', teamUrl);
                    return teamUrl;
                }
            } catch {
                // Ignore invalid URLs.
            }
        }

        console.log(`⚠️ TEAM ${teamId} NOT FOUND IN SITEMAP`);

    } catch (error) {
        console.error('⚠️ SITEMAP LOOKUP FAILED:', error.message);
    }

    // 3. Try the team page without a slug.
    const fallbackUrl =
        `${baseUrl}/en-GB/teams/${teamId}/overview`;

    console.log('🔄 TRYING TEAM URL FALLBACK:', fallbackUrl);

    return fallbackUrl;
}


router.get('/', async (req, res) => {
    const teamId = String(req.query.teamId || '');
    const slug = String(req.query.slug || '').trim();

    if (!/^\d+$/.test(teamId)) {
        return res.status(400).json({
            error: 'A valid teamId is required',
            example: '/team?teamId=8305',
        });
    }

    console.log('\n⚽ FETCHING TEAM:', teamId);

    try {
        const url = await resolveTeamUrl(teamId, slug);

        console.log('🌍 TEAM PAGE URL:', url);

        const { page, pageProps } = await fetchFotMobPage(url);

        const output = {
            teamId,
            sourceUrl: url,
            page,
            ...pageProps,
        };

        const fileName = `fotmob-team-${teamId}.json`;

        await fs.writeFile(
            fileName,
            JSON.stringify(output, null, 2),
            'utf8'
        );

        console.log('\n✅ TEAM DATA SAVED');
        console.log('FILE:', fileName);
        console.log('TEAM ID:', teamId);
        console.log('PAGE:', page);
        console.log('PAGE PROPS KEYS:', Object.keys(pageProps));

        return res.json(output);

    } catch (error) {
        console.error(`❌ FOTMOB TEAM ${teamId} ERROR:`, error);

        return res.status(502).json({
            error: error.message,
            teamId,
        });
    }
});

export default router;