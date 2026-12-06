// Captures light and dark, desktop and mobile screenshots of key pages from the running local stack into
// docs/screenshots and refreshes the screenshot table in README.md.
// Usage: node scripts/screenshots.mjs   (normally run through `npm run docs:screenshots`)
import { chromium, devices } from 'playwright-core';
import sharp from 'sharp';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { companyInfo } from '@seferbiz/company';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(root, 'docs', 'screenshots');
const readmePath = path.join(root, 'README.md');
const baseUrl = (process.env.SCREENSHOT_BASE_URL || `https://${process.env.APP_DOMAIN || 'biz.loc'}:${process.env.HTTPS_PORT || 9443}`).replace(/\/$/, '');
const email = process.env.SEED_USER_EMAIL || companyInfo.personMain.email;
const password = process.env.SEED_USER_PASSWORD || 'example123';
const year = new Intl.DateTimeFormat('en-US', { timeZone: process.env.TZ || 'America/Chicago', year: 'numeric' }).format(new Date());

const pages = [
  { slug: 'dashboard', title: 'Dashboard', path: '/' },
  { slug: 'invoices', title: 'Invoices', path: '/invoices' },
  { slug: 'recurring-invoices', title: 'Recurring invoices', path: '/invoices/recurring' },
  { slug: 'client', title: 'Client', path: '/clients/1' },
  { slug: 'time', title: 'Time', path: '/time' },
  { slug: 'time-charts', title: 'Time charts', path: '/time/charts?view=timeline' },
  { slug: 'expenses', title: 'Expenses', path: '/expenses' },
  { slug: 'year', title: 'Year', path: `/years/${year}` }
];
const schemes = ['light', 'dark'];
// The dev server compiles pages on demand, so keep this modest.
const concurrency = Math.max(1, Number(process.env.SCREENSHOT_CONCURRENCY) || 4);
// Every shot is exactly one screen: a 16:9 monitor for desktop and an iPhone for mobile.
const viewports = [
  { name: 'desktop', context: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 } },
  { name: 'mobile', context: { ...devices['iPhone 15'], viewport: { width: 393, height: 852 }, deviceScaleFactor: 3 } }
];

async function launch() {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return chromium.launch();
  }
}

async function signIn(browser) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  // The dev server can be slow right after a restart, and submitting before the page has hydrated
  // posts the form as a plain GET, so wait for the page to settle and retry the whole attempt.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await page.goto(`${baseUrl}/login`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('input[name="email"]', { timeout: 15000 });
      await page.waitForTimeout(500);
      await page.fill('input[name="email"]', email);
      await page.fill('input[name="password"]', password);
      await page.click('button[type="submit"]');
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15000 });
      break;
    } catch (error) {
      if (attempt >= 8) throw new Error(`Could not sign in at ${baseUrl}. Is the local stack running (\`npm start\`) and seeded? (${error.message.split('\n')[0]})`);
      await page.waitForTimeout(3000);
    }
  }
  const state = await context.storageState();
  await context.close();
  return state;
}

async function capture(browser, state, viewport, scheme, target) {
  const context = await browser.newContext({
    ...viewport.context, ignoreHTTPSErrors: true, storageState: state, reducedMotion: 'reduce', colorScheme: scheme
  });
  const page = await context.newPage();
  await page.goto(`${baseUrl}${target.path}`, { waitUntil: 'networkidle', timeout: 60000 });
  if (new URL(page.url()).pathname.startsWith('/login')) throw new Error(`Signed out while opening ${target.path}`);
  // The Next.js dev overlay badge isn't part of the app.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.evaluate(() => globalThis.document.fonts.ready);
  await page.waitForTimeout(1500);
  // A page that failed to load shows an error alert; never publish that as documentation.
  const errors = await page.locator('[data-slot="alert"][role="alert"]').allInnerTexts();
  if (errors.length) throw new Error(`${target.path} (${viewport.name}, ${scheme}) shows an error: ${errors.join(' | ').replace(/\s+/g, ' ')}`);
  const file = `${target.slug}-${viewport.name}${scheme === 'dark' ? '-dark' : ''}.png`;
  await page.screenshot({ path: path.join(stagingDir, file) });
  await context.close();
  return file;
}

function screenshotSection() {
  const table = (scheme) => {
    const suffix = scheme === 'dark' ? '-dark' : '';
    const rows = pages.map((target) => {
      const image = (name, width) => `<img src="docs/screenshots/${target.slug}-${name}${suffix}.png" alt="${target.title} (${name}, ${scheme})" width="${width}">`;
      return `| ${target.title} | ${image('desktop', 520)} | ${image('mobile', 170)} |`;
    });
    return ['| Page | Desktop | Mobile |', '| --- | --- | --- |', ...rows];
  };
  return [
    '<!-- screenshots:start -->',
    '## Screenshots',
    '',
    'Generated from the demo seed data by `npm run docs:screenshots`.',
    '',
    '### Light',
    '',
    ...table('light'),
    '',
    '### Dark',
    '',
    ...table('dark'),
    '<!-- screenshots:end -->'
  ].join('\n');
}

async function updateReadme() {
  const readme = await readFile(readmePath, 'utf8');
  const section = screenshotSection();
  const block = /<!-- screenshots:start -->[\s\S]*?<!-- screenshots:end -->/;
  const updated = block.test(readme)
    ? readme.replace(block, () => section)
    : readme.replace(/\n## Local Development/, () => `\n${section}\n\n## Local Development`);
  if (updated === readme && !block.test(readme)) throw new Error('Could not find where to put the screenshots in README.md');
  await writeFile(readmePath, updated);
}

const stagingDir = path.join(root, 'docs', '.screenshots-staging');
await rm(stagingDir, { recursive: true, force: true });
await mkdir(stagingDir, { recursive: true });
const browser = await launch();
try {
  const state = await signIn(browser);
  const jobs = schemes.flatMap((scheme) => viewports.flatMap((viewport) => pages.map((target) => ({ scheme, viewport, target }))));
  let next = 0;
  let failed = false;
  // Each shot has its own browser context, so run several at once; stop handing out work after a failure.
  const worker = async () => {
    while (!failed && next < jobs.length) {
      const { scheme, viewport, target } = jobs[next++];
      console.log(`Capturing ${target.slug} (${viewport.name}, ${scheme})`);
      try {
        await capture(browser, state, viewport, scheme, target);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
} catch (error) {
  await rm(stagingDir, { recursive: true, force: true });
  throw error;
} finally {
  await browser.close();
}
// Re-encode every PNG losslessly (same pixels, smaller files) to keep the repo from growing with each refresh.
const optimized = { before: 0, after: 0 };
for (const name of await readdir(stagingDir)) {
  const file = path.join(stagingDir, name);
  const original = await readFile(file);
  const smaller = await sharp(original).png({ compressionLevel: 9, effort: 10, palette: false }).toBuffer();
  optimized.before += original.length;
  optimized.after += Math.min(original.length, smaller.length);
  if (smaller.length < original.length) await writeFile(file, smaller);
}
console.log(`Optimized PNGs: ${(optimized.before / 1e6).toFixed(1)} MB -> ${(optimized.after / 1e6).toFixed(1)} MB`);
// Replace the old screenshots only once every new one was captured.
await mkdir(outputDir, { recursive: true });
for (const name of await readdir(outputDir)) {
  if (name.endsWith('.png')) await rm(path.join(outputDir, name));
}
await cp(stagingDir, outputDir, { recursive: true });
await rm(stagingDir, { recursive: true, force: true });
await updateReadme();
console.log(`Updated ${pages.length * viewports.length * schemes.length} screenshots in docs/screenshots and README.md`);
