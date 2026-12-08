
import puppeteer from 'puppeteer';

const FOTMOB_HOME = 'https://www.fotmob.com/';

function getMatchesDate(response) {
    try {
        return new URL(response.url()).searchParams.get('date');
    } catch {
        return null;
    }
}

function isMatchesResponse(response, date) {
    const url = new URL(response.url());

    return (
        url.pathname === '/api/data/matches' &&
        url.searchParams.get('date') === date &&
        response.status() === 200
    );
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

        // Listen to native FotMob matches requests.
        page.on('request', request => {
            if (request.url().includes('/api/data/matches')) {
                console.log('\n🌐 FOTMOB REQUEST:', {
                    url: request.url(),
                    method: request.method(),
                    hasXMas: Boolean(request.headers()['x-mas']),
                });
            }
        });

        page.on('response', response => {
            if (response.url().includes('/api/data/matches')) {
                console.log('\n📥 FOTMOB RESPONSE:', {
                    date: getMatchesDate(response),
                    status: response.status(),
                    url: response.url(),
                });
            }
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

        // HTTP error responses from FotMob.
        page.on('request', request => {
            request.on('response', response => {
                if (response.status() >= 400) {
                    console.log('⚠️ HTTP ERROR:', {
                        url: request.url(),
                        status: response.status(),
                    });
                }
            });
        });



        page.on('console', message => {
            console.log('🌐 BROWSER:', message.text());
        });

        page.on('pageerror', error => {
            console.log('❌ BROWSER ERROR:', error.message);
        });

        page.on('requestfailed', request => {
            console.log('❌ REQUEST FAILED:', {
                url: request.url(),
                error: request.failure()?.errorText,
            });
        });

        // Capture the initial native matches response.
        const initialResponsePromise = page.waitForResponse(
            response =>
                response.url().includes('/api/data/matches'),
            { timeout: 30000 }
        );

        console.log('\n🌍 OPENING FOTMOB');

        await page.goto(FOTMOB_HOME, {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
        });

        console.log('✅ FOTMOB PAGE LOADED');

        const initialResponse = await initialResponsePromise;

        if (initialResponse.status() !== 200) {
            throw new Error(
                `Initial FotMob matches request returned HTTP ${initialResponse.status()}`
            );
        }

        let selectedResponse = initialResponse;
        let loadedDate = getMatchesDate(initialResponse);

        console.log('\n📅 INITIAL DATE:', loadedDate);
        console.log('📅 REQUESTED DATE:', date);

        // If FotMob loaded another date, use its own date navigation.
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

            // Start listening BEFORE clicking so we don't miss the response.
            const targetResponsePromise = page.waitForResponse(
                response =>
                    isMatchesResponse(response, date),
                { timeout: 30000 }
            );

            await targetLink.click();

            console.log('🖱️ CLICKED:', targetHref);

            selectedResponse = await targetResponsePromise;

            loadedDate = getMatchesDate(selectedResponse);
        }

        // Read the actual response returned by FotMob.
        const result = await readMatchesResponse(selectedResponse);

        console.log('\n✅ MATCHES SUCCESSFULLY CAPTURED');
        console.log('Requested date:', date);
        console.log('Loaded date:', loadedDate);
        console.log('Leagues:', result.totalLeagues);
        console.log('Matches:', result.totalMatches);

        if (loadedDate !== date) {
            throw new Error(
                `Date mismatch: requested ${date}, loaded ${loadedDate}`
            );
        }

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

    } finally {
        if (browser) {
            await browser.close();
            console.log('\n🔒 BROWSER CLOSED');
        }
    }
}
