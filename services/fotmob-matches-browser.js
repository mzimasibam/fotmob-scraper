
import puppeteer from 'puppeteer';

const FOTMOB_HOME = 'https://www.fotmob.com/';

const CACHE_TTL = 55 * 1000;
const RESPONSE_TIMEOUT = 60000;

let browserPromise = null;
let pagePromise = null;

// Prevent concurrent requests from using the same page.
let requestQueue = Promise.resolve();

// Cache successful responses.
const matchesCache = new Map();

async function getBrowser() {
    if (!browserPromise) {
        browserPromise = puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
            ],
        }).then(browser => {
            console.log('🚀 Chromium started');

            browser.on('disconnected', () => {
                console.log('⚠️ Chromium disconnected');

                browserPromise = null;
                pagePromise = null;
            });

            return browser;
        }).catch(error => {
            browserPromise = null;
            throw error;
        });
    }

    return browserPromise;
}

async function createPage() {
    const browser = await getBrowser();
    const page = await browser.newPage();

    await page.setViewport({
        width: 1280,
        height: 800,
    });

    await page.setRequestInterception(true);

    // Configure interception only once per page.
    page.on('request', request => {
        const type = request.resourceType();

        if (
            ['image', 'font', 'media', 'stylesheet'].includes(type)
        ) {
            request.abort().catch(() => { });
            return;
        }

        request.continue().catch(() => { });
    });

    page.on('request', request => {
        if (request.url().includes('/api/data/matches')) {
            console.log('🌐 MATCH REQUEST:', {
                hasXMas: Boolean(request.headers()['x-mas']),
                url: request.url(),
            });
        }
    });

    page.on('response', response => {
        if (response.url().includes('/api/data/matches')) {
            console.log('📥 MATCH RESPONSE:', {
                status: response.status(),
                url: response.url(),
            });
        }
    });

    page.on('pageerror', error => {
        console.log('❌ PAGE ERROR:', error.message);
    });

    return page;
}

async function getPage() {
    if (!pagePromise) {
        pagePromise = createPage().catch(error => {
            pagePromise = null;
            throw error;
        });
    }

    const page = await pagePromise;

    if (page.isClosed()) {
        pagePromise = null;
        return getPage();
    }

    return page;
}

function isMatchesResponse(response, date) {
    try {
        const url = new URL(response.url());

        return (
            url.pathname === '/api/data/matches' &&
            url.searchParams.get('date') === date &&
            response.status() === 200
        );
    } catch {
        return false;
    }
}

async function readMatchesResponse(response) {
    const data = await response.json();

    if (!Array.isArray(data.leagues)) {
        throw new Error('Invalid FotMob matches response');
    }

    const totalMatches = data.leagues.reduce(
        (total, league) =>
            total + (league.matches?.length || 0),
        0
    );

    return {
        leagues: data.leagues,
        totalLeagues: data.leagues.length,
        totalMatches,
    };
}

function getCacheKey({
    date,
    timezone,
    ccode3,
    includeNextDayLateNight,
}) {
    return JSON.stringify({
        date,
        timezone,
        ccode3,
        includeNextDayLateNight,
    });
}

async function fetchMatches({
    date,
    timezone,
    ccode3,
    includeNextDayLateNight,
}) {
    const startedAt = Date.now();

    console.log('\n⚽ FETCHING FOTMOB MATCHES');
    console.log('📅 DATE:', date);

    const page = await getPage();

    await page.emulateTimezone(timezone);

    await page.setExtraHTTPHeaders({
        'Accept-Language': 'en-ZA,en;q=0.9',
    });

    const targetUrl = new URL(FOTMOB_HOME);

    targetUrl.searchParams.set('date', date);
    targetUrl.searchParams.set('timezone', timezone);
    targetUrl.searchParams.set('ccode3', ccode3);
    targetUrl.searchParams.set(
        'includeNextDayLateNight',
        String(includeNextDayLateNight)
    );

    console.log('🌍 OPENING:', targetUrl.toString());

    // Start listening before navigation.
    const matchesPromise = page.waitForResponse(
        response => isMatchesResponse(response, date),
        { timeout: RESPONSE_TIMEOUT }
    );

    try {
        await page.goto(targetUrl.toString(), {
            waitUntil: 'domcontentloaded',
            timeout: RESPONSE_TIMEOUT,
        });
    } catch (error) {
        // Prevent an unhandled rejection if navigation fails.
        matchesPromise.catch(() => { });
        throw error;
    }

    console.log('✅ FOTMOB PAGE LOADED');

    const matchesResponse = await matchesPromise;
    const result = await readMatchesResponse(matchesResponse);

    const elapsed = (
        (Date.now() - startedAt) / 1000
    ).toFixed(2);

    console.log('\n✅ MATCHES CAPTURED');
    console.log('🏆 LEAGUES:', result.totalLeagues);
    console.log('⚽ MATCHES:', result.totalMatches);
    console.log('⏱️ TOTAL TIME:', `${elapsed}s`);

    return {
        success: true,
        requestedDate: date,
        loadedDate: date,
        timezone,
        sourceUrl: matchesResponse.url(),
        leagues: result.leagues,
        totalLeagues: result.totalLeagues,
        totalMatches: result.totalMatches,
        elapsedSeconds: Number(elapsed),
        cached: false,
    };
}

export async function fetchFotMobMatches({
    date,
    timezone = 'Africa/Johannesburg',
    ccode3 = 'ZAF',
    includeNextDayLateNight = true,
}) {
    const options = {
        date,
        timezone,
        ccode3,
        includeNextDayLateNight,
    };

    // Serialize all requests using the shared browser page.
    const currentRequest = requestQueue.then(async () => {
        const cacheKey = getCacheKey(options);
        const cached = matchesCache.get(cacheKey);

        if (
            cached &&
            Date.now() - cached.timestamp < CACHE_TTL
        ) {
            console.log('⚡ MATCHES CACHE HIT:', date);

            return {
                ...cached.result,
                elapsedSeconds: 0,
                cached: true,
            };
        }

        const result = await fetchMatches(options);

        matchesCache.set(cacheKey, {
            timestamp: Date.now(),
            result,
        });

        // Keep the cache small.
        if (matchesCache.size > 5) {
            const oldestKey = matchesCache.keys().next().value;
            matchesCache.delete(oldestKey);
        }

        return result;
    });

    // Keep the queue usable even if one request fails.
    requestQueue = currentRequest.catch(() => { });

    return currentRequest;
}
