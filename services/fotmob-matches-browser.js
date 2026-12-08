
import puppeteer from 'puppeteer';

const FOTMOB_HOME = 'https://www.fotmob.com/';

function getMatchesDate(response) {
    try {
        return new URL(response.url()).searchParams.get('date');
    } catch {
        return null;
    }
}

function isMatchesRequest(response) {
    try {
        return new URL(response.url()).pathname === '/api/data/matches';
    } catch {
        return false;
    }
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
        data,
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
        console.log('📅 Requested date:', date);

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

        // Browser JavaScript console.
        page.on('console', message => {
            console.log('🌐 BROWSER:', message.text());
        });

        // JavaScript execution errors.
        page.on('pageerror', error => {
            console.log('❌ BROWSER ERROR:', error.message);
        });

        // Failed network requests.
        page.on('requestfailed', request => {
            console.log('❌ REQUEST FAILED:', {
                url: request.url(),
                error: request.failure()?.errorText,
            });
        });

        // Log native FotMob matches requests.
        page.on('request', request => {
            if (isMatchesRequest(request)) {
                console.log('\n🌐 FOTMOB REQUEST:', {
                    url: request.url(),
                    method: request.method(),
                    hasXMas: Boolean(
                        request.headers()['x-mas']
                    ),
                });
            }
        });

        // Log responses and HTTP errors.
        page.on('response', response => {
            const url = response.url();

            if (isMatchesRequest(response)) {
                console.log('\n📥 FOTMOB RESPONSE:', {
                    date: getMatchesDate(response),
                    status: response.status(),
                    url,
                });
            }

            if (response.status() >= 400) {
                console.log('⚠️ HTTP ERROR:', {
                    url,
                    status: response.status(),
                });
            }
        });

        console.log('\n🌍 OPENING FOTMOB');

        // Listen for the initial successful native matches response.
        const initialResponsePromise = page.waitForResponse(
            response =>
                isMatchesResponse(
                    response,
                    getMatchesDate(response)
                ),
            { timeout: 60000 }
        );

        await page.goto(FOTMOB_HOME, {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
        });

        console.log('✅ FOTMOB PAGE LOADED');

        let initialResponse;

        try {
            initialResponse = await initialResponsePromise;
        } catch (error) {
            throw new Error(
                `FotMob did not produce a successful initial matches response: ${error.message}`
            );
        }

        let selectedResponse = initialResponse;
        let loadedDate = getMatchesDate(initialResponse);

        console.log('\n📅 INITIAL DATE:', loadedDate);
        console.log('📅 REQUESTED DATE:', date);

        // Navigate using FotMob's own frontend if dates differ.
        if (loadedDate !== date) {
            console.log('\n➡️ NAVIGATING TO REQUESTED DATE');

            const targetHref = `/?date=${date}`;

            const targetLink = await page.$(
                `a[href="${targetHref}"]`
            );

            if (!targetLink) {
                const availableLinks = await page.$$eval(
                    'a[aria-label]',
                    links => links.map(link => ({
                        label: link.getAttribute('aria-label'),
                        href: link.getAttribute('href'),
                    }))
                );

                console.log(
                    'AVAILABLE DATE LINKS:',
                    availableLinks
                );

                throw new Error(
                    `FotMob does not currently expose the date link ${targetHref}`
                );
            }

            // Listen before clicking to avoid missing the response.
            const targetResponsePromise = page.waitForResponse(
                response => isMatchesResponse(response, date),
                { timeout: 60000 }
            );

            await targetLink.click();

            console.log('🖱️ CLICKED:', targetHref);

            selectedResponse = await targetResponsePromise;
            loadedDate = getMatchesDate(selectedResponse);
        }

        // Read the actual native FotMob response.
        const result = await readMatchesResponse(selectedResponse);

        if (loadedDate !== date) {
            throw new Error(
                `Date mismatch: requested ${date}, loaded ${loadedDate}`
            );
        }

        console.log('\n✅ MATCHES SUCCESSFULLY CAPTURED');
        console.log('Requested date:', date);
        console.log('Loaded date:', loadedDate);
        console.log('Leagues:', result.totalLeagues);
        console.log('Matches:', result.totalMatches);

        return {
            success: true,
            requestedDate: date,
            loadedDate,
            timezone,
            sourceUrl: selectedResponse.url(),
            leagues: result.data.leagues,
            totalLeagues: result.totalLeagues,
            totalMatches: result.totalMatches,
        };

    } catch (error) {
        console.error('\n❌ MATCHES ERROR:', error.message);
        throw error;

    } finally {
        if (browser) {
            await browser.close();
            console.log('\n🔒 BROWSER CLOSED');
        }
    }
}
