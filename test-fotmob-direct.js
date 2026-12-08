
import { gotScraping } from 'got-scraping';

const date = '20261209';

const url = new URL(
    'https://www.fotmob.com/api/data/matches'
);

url.searchParams.set('date', date);
url.searchParams.set('timezone', 'Africa/Johannesburg');
url.searchParams.set('ccode3', 'ZAF');
url.searchParams.set('includeNextDayLateNight', 'true');

async function test() {
    const started = Date.now();

    try {
        console.log('Testing direct FotMob HTTP request...');
        console.log(url.toString());

        const response = await gotScraping(url.toString(), {
            responseType: 'text',
            timeout: {
                request: 15000,
            },
            retry: {
                limit: 0,
            },
            headers: {
                accept: 'application/json',
                referer: 'https://www.fotmob.com/',
            },
        });

        const elapsed = (
            (Date.now() - started) / 1000
        ).toFixed(2);

        console.log('\nHTTP STATUS:', response.statusCode);
        console.log('CONTENT TYPE:', response.headers['content-type']);
        console.log('TIME:', elapsed, 'seconds');

        const data = JSON.parse(response.body);

        if (!Array.isArray(data.leagues)) {
            throw new Error('No leagues array in response');
        }

        const totalMatches = data.leagues.reduce(
            (sum, league) =>
                sum + (league.matches?.length || 0),
            0
        );

        console.log('\nSUCCESS!');
        console.log('LEAGUES:', data.leagues.length);
        console.log('MATCHES:', totalMatches);

    } catch (error) {
        console.log('\nDIRECT HTTP FAILED');
        console.log('STATUS:', error.response?.statusCode);
        console.log('ERROR:', error.message);
        console.log(
            'BODY:',
            String(error.response?.body || '').slice(0, 500)
        );
    }
}

test();
