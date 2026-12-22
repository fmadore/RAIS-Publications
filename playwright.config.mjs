import { defineConfig, devices } from '@playwright/test';

// The made-up corpus of tests/fixture_site.py:
//   python -m tests.fixture_site build/fixture-site
const PORT = 8973;
const python = process.env.PYTHON || 'python';

export default defineConfig({
    testDir: 'tests/e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    reporter: process.env.CI ? [['list'], ['github']] : 'list',
    use: { baseURL: `http://localhost:${PORT}`, trace: 'on-first-retry', permissions: ['clipboard-read', 'clipboard-write'] },
    retries: process.env.CI ? 1 : 0,
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    webServer: { command: `${python} -m http.server ${PORT} --directory build/fixture-site`, port: PORT, reuseExistingServer: !process.env.CI, stderr: 'ignore' }
});
