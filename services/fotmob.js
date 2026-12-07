
import { gotScraping } from 'got-scraping';

const client = gotScraping.extend({
    throwHttpErrors: false,
    http2: false,
    dnsLookupIpVersion: 4,
    retry: {
        limit: 2,
    },
    timeout: {
        request: 30000,
    },
    headers: {
        'accept-language': 'en-US,en;q=0.9',
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
});

export async function fetchMatch(matchId) {
    if (!/^\d+$/.test(String(matchId))) {
        throw new Error('Invalid match ID');
    }

    const url = `https://www.fotmob.com/match/${matchId}`;

    console.log('🌍 FETCHING FOTMOB PAGE:', url);

    const response = await client.get(url, {
        followRedirect: true,
    });

    console.log('FOTMOB STATUS:', response.statusCode);

    if (response.statusCode !== 200) {
        throw new Error(`FotMob returned HTTP ${response.statusCode}`);
    }

    const html = response.body;

    const match = html.match(
        /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
    );

    if (!match) {
        throw new Error('FotMob NEXT_DATA not found');
    }

    let nextData;

    try {
        nextData = JSON.parse(match[1]);
    } catch {
        throw new Error('Could not parse FotMob NEXT_DATA');
    }

    const pageProps = nextData?.props?.pageProps;

    if (!pageProps) {
        throw new Error('FotMob pageProps missing');
    }

    console.log('✅ FOTMOB MATCH DATA EXTRACTED');
    console.log('MATCH ID:', matchId);
    console.log('AVAILABLE FIELDS:', Object.keys(pageProps));

    // Return the complete original pageProps object.
    // No filtering, renaming, or restructuring.
    return pageProps;
}
