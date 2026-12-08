
import puppeteer from 'puppeteer';

const FOTMOB_HOME = 'https://www.fotmob.com/';

let browser = null;
let page = null;

// Prevent simultaneous requests from controlling the same page.
let requestQueue = Promise.resolve();

async function getPersistentPage(timezone) {
    // Launch Chromium only once.
    if (!browser) {
        console.log('\n🚀 STARTING PERSISTENT CHROMIUM');

        browser = await puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
            ],
        });

        browser.on('disconnected', () => {
            console.log('⚠️ CHROMIUM DISCONNECTED');

            browser = null;
            page = null;
        });
    }

    // Reuse the existing page.
    if (!page || page.isClosed()) {
        console.log('🌐 CREATING FOTMOB PAGE');

        page = await browser.newPage();

        await page.setViewport({
            width: 1280,
            height: 800,
        });

        await page.setCacheEnabled(true);

        // Browser timezone.
        await page.emulateTimezone(timezone);

        await page.setExtraHTTPHeaders({
            'Accept-Language': 'en-ZA,en;q=0.9',
        });

        // Native FotMob requests.
        page.on('request', request => {
            if (request.url().includes('/api/data/matches')) {
                console.log('\n🌐 MATCH REQUEST:', {
                    url: request.url(),
                    hasXMas: Boolean(
                        request.headers()['x-mas']
                    ),
                });
            }
        });

        // Native FotMob responses.
        page.on('response', response => {
            if (response.url().includes('/api/data/matches')) {
                console.log('\n📥 MATCH RESPONSE:', {
                    status: response.status(),
                    url: response.url(),
                });
            }
        });

        page.on('pageerror', error => {
            console.log('❌ PAGE ERROR:', error.message);
        });

        page.on('requestfailed', request => {
            if (request.url().includes('/api/data/matches')) {
                console.log('⚠️ MATCH REQUEST FAILED:', {
                    url: request.url(),
                    error: request.failure()?.errorText,
                });
            }
        });
    } else {
        // Apply timezone if the next request uses another timezone.
        await page.emulateTimezone(timezone);
    }

    return page;
}

function isSuccessfulMatchesResponse(response, date) {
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
        throw new Error(
            'FotMob response does not contain a leagues array'
        );
    }

    const totalMatches = data.leagues.reduce(
        (total, league) =>
            total +
            (Array.isArray(league.matches)
                ? league.matches.length
                : 0),
        0
    );

    return {
        leagues: data.leagues,
        totalLeagues: data.leagues.length,
        totalMatches,
    };
}

async function fetchMatchesInternal({
    date,
    timezone = 'Africa/Johannesburg',
    ccode3 = 'ZAF',
    includeNextDayLateNight = true,
}) {
    const startedAt = Date.now();

    if (!/^\d{8}$/.test(String(date))) {
        throw new Error('Invalid date. Expected YYYYMMDD.');
    }

    try {
        console.log('\n⚽ FETCHING FOTMOB MATCHES');
        console.log('📅 DATE:', date);

        const currentPage = await getPersistentPage(timezone);

        // Build the requested FotMob URL.
        const targetUrl = new URL(FOTMOB_HOME);

        targetUrl.searchParams.set('date', date);
        targetUrl.searchParams.set('timezone', timezone);
        targetUrl.searchParams.set('ccode3', ccode3);
        targetUrl.searchParams.set(
            'includeNextDayLateNight',
            String(includeNextDayLateNight)
        );

        console.log('\n🌍 NAVIGATING:', targetUrl.toString());

        // Register the listener BEFORE navigation.
        // Initial HTTP 401 responses are ignored.
        const matchesPromise = currentPage.waitForResponse(
            response =>
                isSuccessfulMatchesResponse(response, date),
            {
                timeout: 60000,
            }
        );

        try {
            // Reuse the same browser page.
            // Reloads FotMob to obtain fresh match data.
            await currentPage.goto(targetUrl.toString(), {
                waitUntil: 'domcontentloaded',
                timeout: 60000,
            });
        } catch (navigationError) {
            // Avoid an unhandled timeout if navigation fails.
            await matchesPromise.catch(() => { });

            throw navigationError;
        }

        console.log('✅ FOTMOB PAGE LOADED');

        // Wait for the authenticated native response.
        const matchesResponse = await matchesPromise;

        const result = await readMatchesResponse(matchesResponse);

        const elapsed = (
            (Date.now() - startedAt) / 1000
        ).toFixed(2);

        console.log('\n✅ MATCHES SUCCESSFULLY CAPTURED');
        console.log('📅 DATE:', date);
        console.log('🏆 LEAGUES:', result.totalLeagues);
        console.log('⚽ MATCHES:', result.totalMatches);
        console.log('⏱️ REQUEST TIME:', `${elapsed}s`);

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
        };

    } catch (error) {
        console.error('\n❌ FOTMOB ERROR:', error.message);
        throw error;
    }
}

// Serialize requests so the database cannot cause
// competing navigations on the persistent browser page.
export function fetchFotMobMatches(options) {
    const currentRequest = requestQueue.then(() =>
        fetchMatchesInternal(options)
    );

    requestQueue = currentRequest.catch(() => { });

    return currentRequest;
}

// Gracefully close Chromium when Render shuts down.
async function shutdownBrowser() {
    if (browser) {
        console.log('\n🔒 CLOSING PERSISTENT CHROMIUM');

        const currentBrowser = browser;

        browser = null;
        page = null;

        await currentBrowser.close().catch(() => { });
    }
}

process.once('SIGTERM', shutdownBrowser);
process.once('SIGINT', shutdownBrowser);
