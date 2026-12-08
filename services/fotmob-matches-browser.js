
import puppeteer from 'puppeteer';

const FOTMOB_HOME = 'https://www.fotmob.com/';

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
    let browser;

    try {
        console.log('\n⚽ FETCHING FOTMOB MATCHES');
        console.log('📅 DATE:', date);
        console.log('🌍 TIMEZONE:', timezone);
        console.log('🌎 COUNTRY:', ccode3);

        browser = await puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
            ],
        });

        const page = await browser.newPage();

        await page.setViewport({
            width: 1366,
            height: 900,
        });

        // Make the browser use the requested timezone.
        await page.emulateTimezone(timezone);

        // Use South African browser language preferences.
        await page.setExtraHTTPHeaders({
            'Accept-Language': 'en-ZA,en;q=0.9',
        });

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
            console.log('⚠️ REQUEST FAILED:', {
                url: request.url(),
                error: request.failure()?.errorText,
            });
        });

        // Open FotMob directly on the requested date.
        const targetUrl = new URL(FOTMOB_HOME);

        targetUrl.searchParams.set('date', date);

        console.log('\n🌍 OPENING:', targetUrl.toString());

        // Register the response listener before navigation.
        const matchesPromise = page.waitForResponse(
            response => isMatchesResponse(response, date),
            { timeout: 60000 }
        );

        await page.goto(targetUrl.toString(), {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
        });

        console.log('✅ FOTMOB PAGE LOADED');

        // Wait for FotMob's own frontend to produce the
        // authenticated response for the requested date.
        const matchesResponse = await matchesPromise;

        const result = await readMatchesResponse(matchesResponse);

        console.log('\n✅ MATCHES CAPTURED');
        console.log('📅 DATE:', date);
        console.log('🏆 LEAGUES:', result.totalLeagues);
        console.log('⚽ MATCHES:', result.totalMatches);
        console.log('🔗 SOURCE:', matchesResponse.url());

        return {
            success: true,
            requestedDate: date,
            loadedDate: date,
            timezone,
            ccode3,
            sourceUrl: matchesResponse.url(),
            leagues: result.leagues,
            totalLeagues: result.totalLeagues,
            totalMatches: result.totalMatches,
        };

    } catch (error) {
        console.error('\n❌ FOTMOB ERROR:', error.message);
        throw error;

    } finally {
        if (browser) {
            await browser.close();
            console.log('\n🔒 BROWSER CLOSED');
        }
    }
}
