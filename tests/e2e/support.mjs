// Shared by the end-to-end suites: launches Chrome, signs in as the demo user once, and opens pages as that user.
// Each suite calls `useBrowser()` at its top level, which registers the before and after hooks for that file.
// Environment: E2E_BASE_URL (default https://biz.loc:9443), E2E_API_URL (default api.<host> of the base URL, plus /v1),
// SEED_USER_EMAIL, SEED_USER_PASSWORD.
/* global document -- the page function in waitForHydration runs in the browser */
import { after, before } from 'node:test';
import { chromium } from 'playwright-core';
import { companyInfo } from '@seferbiz/company';

export const baseUrl = (process.env.E2E_BASE_URL || `https://${process.env.APP_DOMAIN || 'biz.loc'}:${process.env.HTTPS_PORT || 9443}`).replace(/\/$/, '');
const siteUrl = new URL(baseUrl);
export const apiUrl = (process.env.E2E_API_URL || `${siteUrl.protocol}//api.${siteUrl.host}/v1`).replace(/\/$/, '');
export const email = process.env.SEED_USER_EMAIL || companyInfo.personMain.email;
export const password = process.env.SEED_USER_PASSWORD || 'example123';
export const errorAlerts = '[data-slot="alert"][role="alert"]';

let browser;
let signedInState;

async function launch() {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return chromium.launch();
  }
}

// Waits until the page has streamed in (app/(app)/loading.js shows a "Loading" skeleton until then) and React has attached its
// handlers to every interactive element on the page. On the dev server a form submitted
// before that posts as a plain GET, and the test then waits for a response that never comes. Checking for it directly is
// much quicker than waiting for the network to go quiet, which costs at least half a second on every page.
export async function waitForHydration(page) {
  await page.waitForFunction(() => {
    const reactKey = (node, prefix) => Object.getOwnPropertyNames(node).some((key) => key.startsWith(prefix));
    return reactKey(document, '__reactContainer$')
      && !document.querySelector('[role="status"][aria-label="Loading"]')
      && [...document.querySelectorAll('form, button, input, textarea, select')].every((element) => reactKey(element, '__reactProps$'));
  }, null, { timeout: 60000 });
}

export async function openLogin(page) {
  await goTo(page, '/login');
  await page.waitForSelector('input[name="email"]', { timeout: 15000 });
}

export async function submitLogin(page, loginPassword) {
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', loginPassword);
  await page.click('button[type="submit"]');
}

export async function newContext(options = {}) {
  return browser.newContext({ ignoreHTTPSErrors: true, reducedMotion: 'reduce', ...options });
}

async function signIn() {
  const context = await newContext();
  const page = await context.newPage();
  for (let attempt = 1; ; attempt += 1) {
    try {
      await openLogin(page);
      await submitLogin(page, password);
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15000 });
      break;
    } catch (error) {
      if (attempt >= 5) throw new Error(`Could not sign in at ${baseUrl}. Is the local stack running (\`npm start\`) and seeded? (${error.message.split('\n')[0]})`);
      await page.waitForTimeout(3000);
    }
  }
  const state = await context.storageState();
  await context.close();
  return state;
}

// Starts Chrome and signs in before the suite's tests, and closes Chrome after them.
export function useBrowser() {
  before(async () => {
    browser = await launch();
    signedInState = await signIn();
  });
  after(async () => {
    await browser?.close();
  });
}

// Goes to a page and waits for it to be ready to use. The dev server compiles a page on its first visit, so the first load of
// each page can take several seconds.
export async function goTo(page, path) {
  await page.goto(`${baseUrl}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitForHydration(page);
}

// Opens a page as the signed-in user and returns it once the app has finished loading.
export async function openSignedIn(path) {
  const context = await newContext({ storageState: signedInState });
  const page = await context.newPage();
  await goTo(page, path);
  return { context, page };
}

// Opens a page with no session, as a client following a link would.
export async function openSignedOut(path) {
  const context = await newContext();
  const page = await context.newPage();
  await goTo(page, path);
  return { context, page };
}

// Calls the API from inside a signed-in page, so the session cookie goes with it. Used to set up and clean up records, which
// the tests then exercise through the UI. Resolves to { status, body }.
export function apiCall(page, method, path, body) {
  return page.evaluate(async ({ url, method: verb, payload }) => {
    const response = await fetch(url, {
      method: verb,
      credentials: 'include',
      headers: payload === undefined ? {} : { 'Content-Type': 'application/json' },
      body: payload === undefined ? undefined : JSON.stringify(payload)
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, { url: `${apiUrl}${path}`, method, payload: body });
}

export function isApiResponse(method, pattern) {
  return (response) => response.request().method() === method && pattern.test(new URL(response.url()).pathname);
}

export function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TZ || 'America/Chicago' }).format(new Date());
}
