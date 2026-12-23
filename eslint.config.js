import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import { brandLiterals } from '@seferdesign/brand/eslint';
import { a11y } from '@seferdesign/ui/eslint';

export default [
  {
    ignores: ['**/node_modules/**', 'web/.next/**', 'web/out/**', 'cdk/**', 'docs/**', 'apple/**', 'docker/**']
  },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // Unused catch bindings and underscore-prefixed names are deliberate.
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }]
    }
  },
  {
    // The Next.js client: React components (JSX) that run in the browser and on the server.
    files: ['web/**/*.{js,mjs,jsx}'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } }
    },
    rules: {
      // Marks components used only in JSX as used, so no-unused-vars stays accurate.
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn'
    }
  },
  // No color written as a value in the web's code: a color is a role (var(--primary), bg-muted). Data colors say so on their line (`brand literals web --kind web` in the lint script counts the same).
  brandLiterals({ files: ['web/**/*.{js,jsx,mjs}'] }),
  // The shared accessibility rules (jsx-a11y), with biz's own form controls.
  a11y({ files: ['web/**/*.{js,jsx,mjs}'], controlComponents: ['AccessSelect', 'Combobox', 'DatePicker'] })
];
