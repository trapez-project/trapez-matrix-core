import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'node_modules'] },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    files: ['**/*.ts'],
    languageOptions: {
      ecmaVersion: 2023,
      // Node only. Not `globals.browser` — see the rules below.
      globals: globals.node,
    },
    rules: {
      // The boundary, enforced rather than remembered. This library is used
      // by the archivar, which runs in Node with no browser anywhere near it.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react', message: 'This library must run outside a browser. React belongs in the client.' },
            { name: 'react-dom', message: 'This library must run outside a browser.' },
            { name: 'dompurify', message: 'DOMPurify needs a DOM. See doc/architecture.md on what is still missing.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'This library must run in Node too.' },
        { name: 'document', message: 'This library must run in Node too.' },
        { name: 'localStorage', message: 'Storage is passed in, so every consumer can supply its own. See SessionStore.' },
      ],
    },
  },

  // Build and check scripts: Node, and not TypeScript.
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: globals.node },
  },

  {
    files: ['**/*.test.ts', 'src/test/**'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
)
