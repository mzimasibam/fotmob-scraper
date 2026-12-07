
import { gotScraping } from 'got-scraping';

const REQUEST_OPTIONS = {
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
    throwHttpErrors: false,
};

export async function fetchFotMobPage(url) {
    const response = await gotScraping.get(url, REQUEST_OPTIONS);

    if (response.statusCode !== 200) {
        throw new Error(
            `FotMob returned HTTP ${response.statusCode} for ${url}`
        );
    }

    const match = response.body.match(
        /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
    );

    if (!match) {
        throw new Error('FotMob NEXT_DATA not found');
    }

    let nextData;

    try {
        nextData = JSON.parse(match[1]);
    } catch {
        throw new Error('FotMob NEXT_DATA contains invalid JSON');
    }

    const pageProps = nextData?.props?.pageProps;

    if (!pageProps || typeof pageProps !== 'object') {
        throw new Error('FotMob pageProps missing');
    }

    return {
        page: nextData.page,
        pageProps,
    };
}

export async function fetchFotMobXml(url) {
    const response = await gotScraping.get(url, REQUEST_OPTIONS);

    if (response.statusCode !== 200) {
        throw new Error(
            `FotMob sitemap returned HTTP ${response.statusCode}`
        );
    }

    return response.body;
}

// NEW: Fetch FotMob JSON API.
export async function fetchFotMobJson(url) {
    const response = await gotScraping.get(url, {
        ...REQUEST_OPTIONS,

        headers: {
            ...REQUEST_OPTIONS.headers,
            accept: 'application/json, text/plain, */*',
            referer: 'https://www.fotmob.com/',
        },
    });

    console.log('\n========== FOTMOB API HTTP ==========');
    console.log('STATUS:', response.statusCode);
    console.log('CONTENT TYPE:', response.headers['content-type']);
    console.log('CONTENT LENGTH:', response.headers['content-length']);
    console.log('BODY LENGTH:', response.body?.length);
    console.log('=====================================\n');

    if (response.statusCode !== 200) {
        throw new Error(
            `FotMob API returned HTTP ${response.statusCode} for ${url}`
        );
    }

    if (!response.body || !response.body.trim()) {
        throw new Error('FotMob API returned an empty response');
    }

    try {
        return JSON.parse(response.body);
    } catch {
        throw new Error('FotMob API returned invalid JSON');
    }
}
