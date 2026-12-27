import eslintReact from '@eslint-react/eslint-plugin'
import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import reactHooks from 'eslint-plugin-react-hooks'
import { defineConfig, globalIgnores } from 'eslint/config'
import tseslint from 'typescript-eslint'

export default defineConfig(
  globalIgnores(['dist']),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  reactHooks.configs.flat.recommended,
  eslintReact.configs['strict-type-checked'],
  jsxA11y.flatConfigs.strict,
  {
    languageOptions: {
      parserOptions: { projectService: true },
    },
    rules: {
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      // Drag handlers are left out: whatever can be dragged also has a way with the keyboard.
      'jsx-a11y/no-noninteractive-element-interactions': [
        'error',
        { handlers: ['onClick', 'onKeyDown', 'onKeyUp', 'onMouseDown', 'onMouseUp'] },
      ],
    },
  },
  {
    // A click anywhere on a card opens it. The keyboard uses the button inside, which cannot cover
    // the whole card: before version 147, Firefox could not drag a button.
    files: ['src/ui/Lanes.tsx'],
    rules: {
      'jsx-a11y/click-events-have-key-events': 'off',
      'jsx-a11y/no-noninteractive-element-interactions': 'off',
    },
  },
  {
    // Days are text, and today is passed in. Only day.ts turns one into the other.
    files: ['src/core/**', 'src/ui/**'],
    ignores: ['src/core/day.ts', '**/*.test.*'],
    rules: { 'no-restricted-globals': ['error', 'Date'] },
  },
  {
    // The core must stay usable without React, Claude, or any tracker: it only imports itself.
    files: ['src/core/**'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ regex: '^(?!\\./)' }] }],
    },
  },
  {
    // The screens must work with any adapter. Only main.tsx picks one.
    files: ['src/ui/**'],
    ignores: ['**/*.test.tsx', 'src/ui/testing.tsx'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['**/adapters/*'] }],
    },
  },
  {
    // An adapter may be used without this project's screens.
    files: ['src/adapters/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['react*', '**/ui/*'] }],
    },
  },
  prettier,
)
