
import puppeteer from 'puppeteer';

const FOTMOB_HOME = 'https://www.fotmob.com/';

// Reuse Chromium between requests.
let browserPromise = null;

async function getBrowser() {
    if (!browserPromise) {
        browserPromise = puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
            ],
        }).catch(error => {
            browserPromise = null;
            throw error;
        });
    }

    return browserPromise;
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

export async function fetchFotMobMatches({
    date,
    timezone = 'Africa/Johannesburg',
    ccode3 = 'ZAF',
    includeNextDayLateNight = true,
}) {
    let page;

    const startedAt = Date.now();

    try {
        console.log('\n⚽ FETCHING FOTMOB MATCHES');
        console.log('📅 DATE:', date);

        const browser = await getBrowser();

        page = await browser.newPage();

        await page.setViewport({
            width: 1280,
            height: 800,
        });

        await page.emulateTimezone(timezone);

        await page.setExtraHTTPHeaders({
            'Accept-Language': 'en-ZA,en;q=0.9',
        });

        // Block resources that are unnecessary for match data.
        await page.setRequestInterception(true);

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
                    url: request.url(),
                    hasXMas: Boolean(
                        request.headers()['x-mas']
                    ),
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

        // Include ALL requested parameters in the initial URL.
        const targetUrl = new URL(FOTMOB_HOME);

        targetUrl.searchParams.set('date', date);
        targetUrl.searchParams.set('timezone', timezone);
        targetUrl.searchParams.set('ccode3', ccode3);
        targetUrl.searchParams.set(
            'includeNextDayLateNight',
            String(includeNextDayLateNight)
        );

        console.log('🌍 OPENING:', targetUrl.toString());

        // Register listener before navigation.
        const matchesPromise = page.waitForResponse(
            response => isMatchesResponse(response, date),
            { timeout: 60000 }
        );

        await page.goto(targetUrl.toString(), {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
        });

        console.log('✅ FOTMOB PAGE LOADED');

        // Wait for the authenticated native response.
        const matchesResponse = await matchesPromise;

        const result = await readMatchesResponse(matchesResponse);

        const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);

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
        };

    } catch (error) {
        console.error('\n❌ FOTMOB ERROR:', error.message);
        throw error;

    } finally {
        if (page && !page.isClosed()) {
            await page.close().catch(() => { });
        }
    }
}
