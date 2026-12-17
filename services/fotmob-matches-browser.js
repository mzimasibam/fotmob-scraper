import path from 'node:path';
import { chromium } from 'playwright';

const FOTMOB_ORIGIN = 'https://www.fotmob.com/en-GB';
const FOTMOB_API_BASE = 'https://www.fotmob.com/api/data/matches';
const DEFAULT_USER_DATA_DIR = path.resolve(process.cwd(), '.pw-fotmob-profile');

let contextPromise;
let queueChain = Promise.resolve();
const wiredPages = new WeakSet();

function enqueue(task) {
  const next = queueChain.then(task, task);
  queueChain = next.catch(() => { });
  return next;
}

/**
 * Parses a raw "k1=v1; k2=v2" cookie string into Playwright cookie objects
 * scoped to .fotmob.com.
 */
function parseCookieHeader(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return [];

  return cookieHeader
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((pair) => {
      const eqIdx = pair.indexOf('=');
      if (eqIdx === -1) return null;
      const name = pair.slice(0, eqIdx).trim();
      const value = pair.slice(eqIdx + 1).trim();
      if (!name) return null;
      return {
        name,
        value,
        domain: '.fotmob.com',
        path: '/',
      };
    })
    .filter(Boolean);
}

function attachPageDiagnostics(page) {
  if (wiredPages.has(page)) return;
  wiredPages.add(page);

  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error' || type === 'warning') {
      console.log(`[PW console:${type}] ${text}`);
    }
  });

  page.on('pageerror', (err) => {
    console.error('[PW pageerror]', err?.message || err);
  });

  page.on('requestfailed', (request) => {
    const url = request.url();
    // Skip noisy ad/analytics/challenge subresource failures
    if (
      url.includes('doubleclick.net') ||
      url.includes('googlesyndication.com') ||
      url.includes('google-analytics.com') ||
      url.includes('google.com/measurement') ||
      url.includes('challenges.cloudflare.com') ||
      url.includes('awsapprunner.com')
    ) {
      return;
    }
    const failure = request.failure();
    console.warn(
      `[PW requestfailed] ${request.method()} ${url} -> ${failure?.errorText || 'failed'}`
    );
  });
}

async function getPersistentContext(timezone = 'Africa/Johannesburg') {
  if (!contextPromise) {
    const userDataDir = process.env.FOTMOB_USER_DATA_DIR || DEFAULT_USER_DATA_DIR;
    const headless = process.env.FOTMOB_HEADLESS !== 'false';
    const channel = process.env.FOTMOB_BROWSER_CHANNEL || undefined;

    contextPromise = chromium
      .launchPersistentContext(userDataDir, {
        headless,
        ...(channel ? { channel } : {}),
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-blink-features=AutomationControlled',
        ],
        locale: 'en-GB',
        timezoneId: timezone,
      })
      .then(async (ctx) => {
        // Seed cookies from FOTMOB_COOKIE if provided in .env
        const cookies = parseCookieHeader(process.env.FOTMOB_COOKIE);
        if (cookies.length > 0) {
          await ctx.addCookies(cookies).catch(() => { });
        }
        return ctx;
      })
      .catch((err) => {
        contextPromise = null;
        throw err;
      });
  }

  return contextPromise;
}

export async function closeFotMobContext() {
  if (!contextPromise) return;
  const ctx = await contextPromise.catch(() => null);
  contextPromise = null;
  if (ctx) {
    await ctx.close().catch(() => { });
  }
}

function summarizeMatchesPayload(data) {
  const leagues = Array.isArray(data?.leagues) ? data.leagues : [];
  let totalMatches = 0;

  const formattedLeagues = leagues.map((league) => {
    const matches = Array.isArray(league?.matches) ? league.matches : [];
    totalMatches += matches.length;

    return {
      id: league.id ?? null,
      name: league.name ?? 'Unknown League',
      ccode: league.ccode ?? null,
      matchCount: matches.length,
      matches: matches.map((m) => ({
        id: m.id ?? null,
        home: m.home?.name ?? null,
        away: m.away?.name ?? null,
        status: m.status?.reason?.short ?? m.status?.utcTime ?? null,
        time: m.status?.utcTime ?? null,
      })),
    };
  });

  return {
    totalLeagues: formattedLeagues.length,
    totalMatches,
    leagues: formattedLeagues,
    raw: data,
  };
}

/**
 * Direct Node fetch fallback using .env headers (FOTMOB_COOKIE / FOTMOB_X_MAS)
 * when headless Turnstile blocks the browser request.
 */
async function fetchViaEnvHeaders(params) {
  if (!process.env.FOTMOB_COOKIE && !process.env.FOTMOB_X_MAS) {
    return null;
  }

  const url = `${FOTMOB_API_BASE}?${params.toString()}`;
  const headers = {
    accept: '*/*',
    'accept-language': 'en-US,en;q=0.9',
    referer: FOTMOB_ORIGIN,
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    'user-agent':
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  };

  if (process.env.FOTMOB_COOKIE) {
    headers.cookie = process.env.FOTMOB_COOKIE;
  }
  if (process.env.FOTMOB_X_MAS) {
    headers['x-mas'] = process.env.FOTMOB_X_MAS;
  }

  console.log('🛟 Falling back to .env headers for FotMob request...');
  const res = await fetch(url, { method: 'GET', headers });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(
      `Fallback request failed with ${res.status} ${res.statusText}: ${body.slice(0, 300)}`
    );
  }

  const data = await res.json();
  return summarizeMatchesPayload(data);
}

export async function fetchFotMobMatches({
  date,
  timezone = 'Africa/Johannesburg',
  ccode3 = 'ZAF',
  includeNextDayLateNight = true,
}) {
  const params = new URLSearchParams({
    date: String(date),
    timezone: String(timezone),
    ccode3: String(ccode3),
    includeNextDayLateNight: String(Boolean(includeNextDayLateNight)),
  });

  const apiPath = `/api/data/matches?${params.toString()}`;

  return enqueue(async () => {
    try {
      const context = await getPersistentContext(timezone);
      const page = context.pages()[0] || (await context.newPage());
      attachPageDiagnostics(page);

      if (!page.url().startsWith('https://www.fotmob.com')) {
        await page.goto(FOTMOB_ORIGIN, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
        // Brief pause so page scripts & Turnstile can initialize
        await page.waitForTimeout(2500);
      }

      const result = await page.evaluate(async (targetPath) => {
        const res = await fetch(targetPath, {
          headers: {
            accept: '*/*',
            'accept-language': 'en-US,en;q=0.9',
          },
        });
        const text = await res.text();
        return {
          status: res.status,
          statusText: res.statusText,
          body: text,
        };
      }, apiPath);

      if (result.status === 200) {
        const data = JSON.parse(result.body);
        return summarizeMatchesPayload(data);
      }

      const errMsg = `FotMob returned ${result.status} ${result.statusText}: ${result.body.slice(0, 300)}`;
      if (result.status === 403 || result.body.includes('TURNSTILE_SILENT')) {
        const fallbackResult = await fetchViaEnvHeaders(params);
        if (fallbackResult) return fallbackResult;
      }
      throw new Error(errMsg);
    } catch (err) {
      const fallbackResult = await fetchViaEnvHeaders(params).catch(() => null);
      if (fallbackResult) return fallbackResult;
      throw err;
    }
  });

  /**
 * Blocks ad/analytics/tracking hosts so pages load faster and don't spam
 * ERR_ABORTED / FedCM / ad-traffic logs.
 */
  async function installNoiseFilter(page) {
    if (page.__fotmobNoiseFilterInstalled) return;
    page.__fotmobNoiseFilterInstalled = true;

    const blockedHosts = [
      'google-analytics.com',
      'googletagmanager.com',
      'doubleclick.net',
      'googlesyndication.com',
      'adtrafficquality.google',
      'google.com/measurement',
      'hotjar.com',
      'awsapprunner.com',
    ];

    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (blockedHosts.some((host) => url.includes(host))) {
        return route.abort();
      }
      return route.continue();
    });
  }

}
