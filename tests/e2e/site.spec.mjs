import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test as base } from '@playwright/test';

/** Every test also fails on a script error or a missing file. */
const test = base.extend({
    allowedErrors: [[], { option: true }],
    page: async ({ page, allowedErrors }, use) => {
        const errors = [];
        page.on('pageerror', (error) => errors.push(String(error)));
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
        await use(page);
        expect(errors.filter((text) => !allowedErrors.some((ok) => text.includes(ok)))).toEqual([]);
    }
});
const VIEWS = ['semantic-map.html', 'keyword-network.html', 'coauthor-network.html', 'dashboard.html'];
const ready = (page) => expect(page.locator('[data-rv][data-ready="true"]')).toBeVisible();
async function open(page, url) {
    await page.goto(url);
    await ready(page);
}
const typeSelect = (page) => page.getByRole('combobox', { name: 'Type', includeHidden: true });
const count = (page) => page.locator('.facet-count');

for (const view of VIEWS) {
    test.describe(view, () => {
        test('loads, filters and resets', async ({ page }) => {
            await open(page, view);
            await expect(count(page)).toHaveText('46 publications');
            await typeSelect(page).selectOption('preprint');
            await expect(count(page)).toHaveText('1 of 46 publications');
            await expect(page).toHaveURL(/type=preprint/);
            await page.getByRole('button', { name: 'Reset', exact: true }).click();
            await expect(count(page)).toHaveText('46 publications');
            await expect(page).not.toHaveURL(/type=/);
        });

        for (const theme of ['light', 'dark']) {
            test(`has no accessibility violation (${theme})`, async ({ page }) => {
                await open(page, `${view}?theme=${theme}`);
                expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
            });
        }

        test('says so when a preset matches nothing', async ({ page }) => {
            await open(page, `${view}?keyword=nonsense&year=1999`);
            await expect(page.locator('.facet-problem')).toContainText('No keyword “nonsense”.');
            await expect(page.locator('.facet-problem')).toContainText('1999');
            await expect(count(page)).toHaveText('46 publications');
        });

        test.describe('after a failed download', () => {
            test.use({ allowedErrors: ['Failed to load resource', 'net::ERR_FAILED', view.split('.')[0], 'network:'] });
            test('can try again', async ({ page }) => {
                let fail = true;
                await page.route('**/data/publications.json', (route) => (fail ? route.abort() : route.continue()));
                await page.goto(view);
                const retry = page.getByRole('button', { name: 'Try again' });
                await expect(retry).toBeVisible();
                fail = false;
                await retry.click();
                await ready(page);
            });
        });

        test('fits a phone, with the filters folded away', async ({ browser }) => {
            const context = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
            const page = await context.newPage();
            await open(page, view);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
            const bar = await page.locator('.facets').boundingBox();
            for (const button of await page.locator('.facet-actions button:visible').all()) {
                const box = await button.boundingBox();
                expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width);
            }
            await expect(typeSelect(page)).toBeHidden();
            await page.getByRole('button', { name: 'Filters' }).tap();
            await typeSelect(page).selectOption('preprint');
            await expect(page.getByRole('button', { name: 'Filters (1)' })).toHaveAttribute('aria-expanded', 'true');
            await context.close();
        });
    });
}

test('the overview needs no data and builds a snippet', async ({ page }) => {
    const requests = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.goto('index.html');
    await expect(page.locator('.thumb')).toHaveCount(4);
    expect(requests.filter((url) => url.includes('/data/'))).toEqual([]);
    await page.getByRole('combobox', { name: 'Visualisation' }).selectOption('dashboard.html');
    await page.getByLabel('Filters (URL query)').fill('year=2024&keyword=Trust');
    await page.getByLabel('Theme').selectOption('dark');
    await expect(page.locator('#embed-snippet')).toHaveValue(/dashboard\.html\?year=2024&amp;keyword=Trust&amp;theme=dark"/);
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
});

test('typing a keyword filters on a whole match only', async ({ page }) => {
    await open(page, 'dashboard.html');
    const input = page.getByRole('combobox', { name: 'Keyword' });
    await input.fill('Trust');
    await expect(count(page)).not.toHaveText('46 publications');
    await input.fill('Trustt');
    await input.press('Tab');
    await expect(count(page)).toHaveText('46 publications');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('.facet-problem')).toContainText('Trustt');
    await input.fill('');
    await expect(page.locator('.facet-problem')).toBeHidden();
});

for (const view of ['semantic-map.html', 'keyword-network.html']) {
    test(`the wheel scrolls the page over ${view}`, async ({ page }) => {
        await page.setViewportSize({ width: 1000, height: 500 });
        await open(page, view);
        await page.locator('.canvas').hover();
        const before = await page.evaluate(() => scrollY);
        await page.mouse.wheel(0, 120);
        await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before);
    });

    test(`the embed code of ${view} keeps colours and selection`, async ({ page }) => {
        const isMap = view === 'semantic-map.html';
        await open(page, isMap ? view : 'coauthor-network.html');
        if (isMap) await page.getByRole('button', { name: 'Topic', exact: true }).click();
        const search = page.getByRole('combobox', { name: /^Find/ });
        await search.fill(isMap ? 'tundra' : 'madore');
        await search.press('ArrowDown');
        await search.press('Enter');
        await expect(page.locator('.side-heading')).toContainText(isMap ? 'tundra' : 'Madore');
        await page.getByRole('button', { name: 'Copy embed code' }).click();
        await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
        const url = /src="([^"]+)"/.exec(await page.evaluate(() => navigator.clipboard.readText()))[1].replaceAll('&amp;', '&');
        expect(url).toContain('select=');
        if (isMap) expect(url).toContain('color=cluster');
        await open(page, url);
        await expect(page.locator('.side-heading')).toContainText(isMap ? 'tundra' : 'Madore');
    });
}

test('the semantic map can be walked with the keyboard', async ({ page }) => {
    await open(page, 'semantic-map.html');
    await page.locator('.canvas').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.locator('.side-heading a')).toHaveAttribute('href', /eref/);
    await page.keyboard.press('Escape');
    await expect(page.locator('.side-heading')).toHaveCount(0);
});

test('publications without a description have no topic', async ({ page }) => {
    await open(page, 'semantic-map.html?color=cluster');
    await expect(page.locator('.sidebar')).toContainText('No topic');
    await open(page, 'semantic-map.html?select=900');
    await expect(page.locator('.sidebar')).toContainText('too little description');
});

test('German titles are marked as German', async ({ page }) => {
    await open(page, 'semantic-map.html?select=301');
    await expect(page.locator('.side-heading a')).toHaveAttribute('lang', 'de');
});

test('the keyword network leaves out small groups until asked', async ({ page }) => {
    await open(page, 'keyword-network.html');
    const status = page.locator('.rv-status');
    await expect(status).toContainText('3 more in small groups');
    await page.getByLabel('Show small separate groups').check();
    await expect(status).not.toContainText('more in small groups');
    await expect(page).toHaveURL(/small=1/);
    // A keyword that only lives in a small group still opens.
    await open(page, 'keyword-network.html?select=Tundra');
    await expect(page.locator('.side-heading')).toHaveText('Tundra');
});

test('“Most connected” follows the filters', async ({ page }) => {
    await open(page, 'keyword-network.html');
    await page.getByRole('combobox', { name: 'Keyword', exact: true }).fill('Batteries');
    const hubs = page.locator('.sidebar .neighbours');
    await expect(hubs).toContainText('Batteries');
    await expect(hubs).not.toContainText('Trust');
});

test('a second click on a bar clears its filter', async ({ page }) => {
    await open(page, 'dashboard.html');
    const chart = page.locator('section', { has: page.getByRole('heading', { name: 'Top keywords' }) }).locator('canvas');
    const click = () => chart.click({ position: { x: 200, y: 22 } });
    await click();
    await expect(page).toHaveURL(/keyword=/);
    await click();
    await expect(page).not.toHaveURL(/keyword=/);
});

test('charts are described in words', async ({ page }) => {
    await open(page, 'dashboard.html');
    await expect(page.getByRole('img', { name: 'Publication types. Journal article: 18; Book chapter: 15' })).toBeVisible();
});

test('the dashboard explains an empty result', async ({ page }) => {
    await open(page, 'dashboard.html?type=preprint&year=2022');
    await expect(page.locator('.dash-empty')).toBeVisible();
    await expect(page.locator('.dash-grid')).toBeHidden();
    await page.getByRole('button', { name: 'Reset the filters' }).click();
    await expect(page.locator('.dash-grid')).toBeVisible();
});

test('a tap on a phone brings the details into view', async ({ browser }) => {
    const context = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
    const page = await context.newPage();
    await open(page, 'semantic-map.html');
    const search = page.getByRole('combobox', { name: /^Find/ });
    await search.fill('tundra');
    await page.locator('.search-hit').first().tap();
    await expect(page.locator('.side-heading')).toBeInViewport();
    await context.close();
});

test('header=0 and controls=0 leave the picture', async ({ page }) => {
    await open(page, 'keyword-network.html?header=0&controls=0');
    await expect(page.locator('.page-header')).toBeHidden();
    await expect(page.locator('.facets')).toBeHidden();
    await expect(page.locator('.canvas')).toBeVisible();
});
