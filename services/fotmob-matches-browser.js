import path from 'node:path';
import { chromium } from 'playwright';

const FOTMOB_ORIGIN = 'https://www.fotmob.com/en-GB';
const FOTMOB_API_BASE = 'https://www.fotmob.com/api/data/matches';
const DEFAULT_USER_DATA_DIR = path.resolve(process.cwd(), '.pw-fotmob-profile');

let contextPromise;
let queueChain = Promise.resolve();
let latestCapturedXMas = null;

// Per-page state stored in WeakMaps so listeners/interceptors attach once per Page
const wiredPages = new WeakSet();
const pageInterceptedPayloads = new WeakMap();

function enqueue(task) {
  const next = queueChain.then(task, task);
  queueChain = next.catch(() => { });
  return next;
}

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

function getDateStore(page) {
  let map = pageInterceptedPayloads.get(page);
  if (!map) {
    map = new Map();
    pageInterceptedPayloads.set(page, map);
  }
  return map;
}

/**
 * Attaches console/error/network listeners and intercepts FotMob requests/responses
 * so we can capture dynamic `x-mas` headers and `/api/data/matches` JSON payloads.
 */
function attachPageHooks(page) {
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
    if (
      url.includes('doubleclick.net') ||
      url.includes('googlesyndication.com') ||
      url.includes('google-analytics.com') ||
      url.includes('google.com/measurement') ||
      url.includes('challenges.cloudflare.com') ||
      url.includes('awsapprunner.com') ||
      url.includes('images.fotmob.com')
    ) {
      return;
    }
    const failure = request.failure();
    console.warn(
      `[PW requestfailed] ${request.method()} ${url} -> ${failure?.errorText || 'failed'}`
    );
  });

  // Capture `x-mas` (case-insensitive) from any FotMob API request made by the page
  page.on('request', (request) => {
    const url = request.url();
    if (!url.includes('fotmob.com/api/')) return;

    const headers = request.headers();
    const xMas = headers['x-mas'] || headers['X-Mas'] || headers['X-MAS'];
    if (xMas) {
      latestCapturedXMas = xMas;
      console.log('🔑 Captured fresh x-mas header from page request');
    }
  });

  // Intercept 200 responses from `/api/data/matches` and cache by `date` param
  page.on('response', async (response) => {
    try {
      const urlStr = response.url();
      if (!urlStr.includes('/api/data/matches')) return;
      if (response.status() !== 200) return;

      const parsedUrl = new URL(urlStr);
      const dateParam = parsedUrl.searchParams.get('date');
      if (!dateParam) return;

      const json = await response.json().catch(() => null);
      if (json && typeof json === 'object') {
        getDateStore(page).set(dateParam, {
          data: json,
          capturedAt: Date.now(),
        });
        console.log(`📥 Intercepted /api/data/matches response for date=${dateParam}`);
      }
    } catch {
      // Ignore non-JSON or closed-stream responses
    }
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
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--disable-blink-features=AutomationControlled',
        ],
        locale: 'en-GB',
        timezoneId: timezone,
      })
      .then(async (ctx) => {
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
 * Waits up to `timeoutMs` for an intercepted `/api/data/matches` payload for `dateStr`.
 */
function waitForInterceptedDate(page, dateStr, timeoutMs = 4000) {
  const store = getDateStore(page);
  const existing = store.get(dateStr);
  if (existing && Date.now() - existing.capturedAt < 60_000) {
    return Promise.resolve(existing.data);
  }

  return new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const hit = store.get(dateStr);
      if (hit && Date.now() - hit.capturedAt < 60_000) {
        clearInterval(timer);
        resolve(hit.data);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        clearInterval(timer);
        resolve(null);
      }
    }, 150);
  });
}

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
  const dateStr = String(date);

  return enqueue(async () => {
    const context = await getPersistentContext(timezone);
    const page = context.pages()[0] || (await context.newPage());
    attachPageHooks(page);

    const store = getDateStore(page);
    const cached = store.get(dateStr);
    if (cached && Date.now() - cached.capturedAt < 60_000) {
      console.log(`⚡ Returning cached intercepted payload for date=${dateStr}`);
      return summarizeMatchesPayload(cached.data);
    }

    // Remove stale cache entry so we only accept a fresh response
    store.delete(dateStr);

    // Let FotMob's own frontend navigate to the date and sign the API request
    const targetUrl = `${FOTMOB_ORIGIN}?date=${encodeURIComponent(dateStr)}`;
    console.log(`🌐 Navigating to ${targetUrl} ...`);

    const responsePromise = waitForInterceptedDate(page, dateStr, 12_000);

    await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    // 1. Best case: FotMob's frontend fired /api/data/matches?date=YYYYMMDD with a valid x-mas
    const intercepted = await responsePromise;
    if (intercepted) {
      return summarizeMatchesPayload(intercepted);
    }

    // 2. Backup: extract matches directly from Next.js SSR data (#__NEXT_DATA__) on the page
    console.log(`📄 No API response intercepted for ${dateStr}, checking __NEXT_DATA__...`);
    const nextDataMatches = await page.evaluate(() => {
      const el = document.getElementById('__NEXT_DATA__');
      if (!el || !el.textContent) return null;
      try {
        const parsed = JSON.parse(el.textContent);
        const pageProps = parsed?.props?.pageProps;
        // FotMob typically nests SSR match data inside pageProps.matches or pageProps.fallback
        if (pageProps?.matches?.leagues) return pageProps.matches;
        if (pageProps?.leagues) return pageProps;

        const fallback = pageProps?.fallback;
        if (fallback && typeof fallback === 'object') {
          for (const key of Object.keys(fallback)) {
            if (key.includes('/api/data/matches') || key.includes('matches')) {
              if (Array.isArray(fallback[key]?.leagues)) {
                return fallback[key];
              }
            }
          }
        }
        return null;
      } catch {
        return null;
      }
    });

    if (nextDataMatches && Array.isArray(nextDataMatches.leagues)) {
      console.log(`✅ Extracted matches from __NEXT_DATA__ for ${dateStr}`);
      return summarizeMatchesPayload(nextDataMatches);
    }

    throw new Error(
      `Could not intercept /api/data/matches or extract __NEXT_DATA__ for date=${dateStr}`
    );
  });
}
