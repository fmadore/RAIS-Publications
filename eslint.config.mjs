import js from '@eslint/js';
import globals from 'globals';

export default [
    { ignores: ['web/vendor/', 'dist/', 'public/', 'build/', 'test-results/', 'playwright-report/', '.venv/'] },
    js.configs.recommended,
    {
        // Plain scripts, no build step: they share window.RV.
        files: ['web/assets/js/*.js'],
        languageOptions: { ecmaVersion: 2020, sourceType: 'script', globals: globals.browser },
        rules: { eqeqeq: ['error', 'always', { null: 'ignore' }], 'no-implicit-globals': 'error', 'no-shadow': 'error' }
    },
    {
        files: ['**/*.mjs'],
        languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
        rules: { eqeqeq: ['error', 'always', { null: 'ignore' }] }
    }
];
