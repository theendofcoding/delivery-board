/**
 * The rules for the code of this project. They come from properties-file, where each one is
 * explained at more length:
 * https://github.com/properties-file/properties-file/blob/main/eslint/config.ts
 *
 * Two kinds are left out. Some only matter for a library that runs on old JavaScript engines, or
 * outside a browser. Others ask for a comment on every function and type, or for a list of what each one
 * throws, which fits a library that others read the documentation of. Any other rule that is off has its reason next to it.
 *
 * No file can switch a rule off with a comment. An exception goes here, with its reason.
 */
import js from '@eslint/js'
import eslintReact from '@eslint-react/eslint-plugin'
import vitest from '@vitest/eslint-plugin'
import { defineConfig, globalIgnores } from 'eslint/config'
import prettier from 'eslint-config-prettier'
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript'
import { flatConfigs as importX } from 'eslint-plugin-import-x'
import jsdocPlugin from 'eslint-plugin-jsdoc'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import { configs as packageJson } from 'eslint-plugin-package-json'
import preferArrowFunctions from 'eslint-plugin-prefer-arrow-functions'
import reactHooks from 'eslint-plugin-react-hooks'
import { configs as regexp } from 'eslint-plugin-regexp'
import tsdoc from 'eslint-plugin-tsdoc'
import unicorn from 'eslint-plugin-unicorn'
import * as jsoncParser from 'jsonc-eslint-parser'
import { configs as typescript } from 'typescript-eslint'

const TYPESCRIPT = ['**/*.ts', '**/*.tsx']
const TESTS = ['**/*.test.ts', '**/*.test.tsx']

/** `Boolean()` takes an empty text and `0` for a missing value, so a value is compared instead. */
const BOOLEAN_CONVERSIONS = [
  "CallExpression[callee.name='Boolean']",
  "CallExpression > Identifier.arguments[name='Boolean']",
].map((selector) => ({
  selector,
  message:
    "Compare with the value that is meant instead (`=== true`, `!== undefined`, `!== ''`): " +
    "`Boolean` takes `''` and `0` for a missing value.",
}))

export default defineConfig(
  globalIgnores(['dist', 'coverage']),
  { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  regexp['flat/recommended'],
  {
    files: TYPESCRIPT,
    extends: [
      typescript.strictTypeChecked,
      typescript.stylisticTypeChecked,
      unicorn.configs.recommended,
      importX.recommended,
      importX.typescript,
      reactHooks.configs.flat.recommended,
      eslintReact.configs['strict-type-checked'],
      jsxA11y.flatConfigs.strict,
    ],
    plugins: { 'prefer-arrow-functions': preferArrowFunctions, tsdoc, jsdoc: jsdocPlugin },
    languageOptions: {
      parserOptions: { projectService: true },
      globals: { document: 'readonly', window: 'readonly' },
    },
    settings: {
      'import-x/resolver-next': [createTypeScriptImportResolver()],
      jsdoc: { mode: 'typescript' },
    },
    rules: {
      // Types are contracts. `any` and `!` are refused by the presets above, and `as` here: each
      // of them tells the type checker to stop checking.
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      // A return type that is written down cannot change by accident when the code inside does.
      // A function that is passed on right away gets its type from where it goes.
      '@typescript-eslint/explicit-function-return-type': ['error', { allowExpressions: true }],
      // An empty text and `0` are values. A condition says which one is meant.
      '@typescript-eslint/strict-boolean-expressions': [
        'error',
        { allowString: false, allowNumber: false },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        {
          allowNumber: true,
          allowBoolean: true,
          allow: [],
          allowAny: false,
          allowNullish: false,
          allowRegExp: false,
        },
      ],
      '@typescript-eslint/method-signature-style': 'error',
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/consistent-type-exports': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/default-param-last': 'error',
      '@typescript-eslint/member-ordering': [
        'error',
        { default: { memberTypes: ['field', 'constructor', 'method'] } },
      ],
      '@typescript-eslint/naming-convention': [
        'error',
        { selector: 'typeLike', format: ['PascalCase'] },
      ],
      '@typescript-eslint/no-shadow': 'error',
      '@typescript-eslint/no-unnecessary-qualifier': 'error',
      '@typescript-eslint/no-useless-empty-export': 'error',
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/promise-function-async': 'error',
      // The rule above also asks for `async` where there is nothing to wait for.
      '@typescript-eslint/require-await': 'off',

      // Errors go through `noThrow`, which gives them a type.
      'no-restricted-syntax': [
        'error',
        ...BOOLEAN_CONVERSIONS,
        {
          selector: 'TryStatement',
          message: 'Use `noThrow` and `isNormalizedError` from `src/noThrow.ts` instead.',
        },
      ],
      curly: 'error',
      eqeqeq: ['error', 'always'],
      'id-length': ['error', { min: 2, properties: 'never', exceptions: ['_'] }],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      'no-implicit-coercion': 'error',
      'no-param-reassign': 'error',
      // More than that, and nobody can tell from a call which value is which: an object names them.
      'max-params': ['error', 4],
      'no-promise-executor-return': 'error',
      'object-shorthand': ['error', 'properties'],
      'spaced-comment': 'error',
      'sort-imports': ['error', { ignoreCase: true, ignoreDeclarationSort: true }],
      'prefer-arrow-functions/prefer-arrow-functions': ['error', { returnStyle: 'unchanged' }],

      'import-x/no-cycle': 'error',
      'import-x/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
          'newlines-between': 'never',
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],

      // A comment is optional, because most of them would repeat the name of what they are on. One
      // that is there has to match the code and say more than the name does.
      'tsdoc/syntax': 'error',
      'jsdoc/check-param-names': 'error',
      'jsdoc/informative-docs': 'error',
      'jsdoc/require-description': 'error',
      'jsdoc/require-param-description': 'error',
      'jsdoc/require-returns-description': 'error',
      'jsdoc/tag-lines': ['error', 'any', { startLines: 1 }],

      'regexp/require-unicode-regexp': 'error',

      // Off in properties-file too, which says why for each.
      'unicorn/no-array-reduce': 'off',
      'unicorn/no-asterisk-prefix-in-documentation-comments': 'off',
      'unicorn/no-for-each': 'off',
      'unicorn/no-negated-condition': 'off',
      'unicorn/no-nested-ternary': 'off',
      'unicorn/no-null': 'off',
      'unicorn/prefer-type-error': 'off',

      // `break` is the plain way to say that nobody is left for a support turn.
      'unicorn/no-break-in-nested-loop': 'off',

      // Names that everyone knows, most of them from React.
      'unicorn/name-replacements': [
        'error',
        {
          replacements: {
            props: false,
            ref: false,
            refs: false,
            env: false,
            dev: false,
            args: false,
          },
          ignore: [/Props$/u, /Ref$/u],
        },
      ],
      'unicorn/filename-case': ['error', { cases: { camelCase: true, pascalCase: true } }],
      // One value for the whole page is deliberate, such as the drafts that are not saved yet.
      'unicorn/no-top-level-assignment-in-function': 'off',

      // Not in Node 22, which this project supports.
      'unicorn/prefer-get-or-insert-computed': 'off',
      'unicorn/prefer-promise-try': 'off',
      // Newer than the browsers that the build is for. The tests keep to the same types.
      'unicorn/prefer-iterator-to-array': 'off',
      'unicorn/prefer-promise-with-resolvers': 'off',

      'unicorn/no-array-front-mutation': 'error',
      'unicorn/single-line-block-comment-style': ['error', 'single-line'],

      // Drag handlers are left out: whatever can be dragged also has a way with the keyboard.
      'jsx-a11y/no-noninteractive-element-interactions': [
        'error',
        { handlers: ['onClick', 'onKeyDown', 'onKeyUp', 'onMouseDown', 'onMouseUp'] },
      ],
    },
  },
  {
    files: [...TESTS, 'src/ui/testing.tsx'],
    extends: [vitest.configs.recommended],
    rules: {
      'vitest/prefer-strict-equal': 'error',
      // Looking for something on the screen is an assertion too: it fails when nothing is there.
      'vitest/expect-expect': [
        'error',
        { assertFunctionNames: ['expect*', '**.findBy*', '**.getBy*'] },
      ],
      // A test is easiest to read as `expect(what(aCase))`, with its helpers next to it.
      'unicorn/consistent-function-scoping': 'off',
      'unicorn/max-nested-calls': 'off',
      'unicorn/no-await-expression-member': 'off',
      // People can write any address in a comment.
      'unicorn/prefer-https': 'off',
    },
  },
  {
    // Runs in a terminal, where this is the output.
    files: ['src/serve.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // What everything else uses instead of `try`.
    files: ['src/noThrow.ts'],
    rules: { 'no-restricted-syntax': ['error', ...BOOLEAN_CONVERSIONS] },
  },
  {
    // The one place that takes the word of GitHub, and of the files that this tool wrote. Whoever
    // asks says what the answer looks like, so the type is only in what it returns.
    files: ['src/adapters/github/trusted.ts'],
    rules: {
      '@typescript-eslint/consistent-type-assertions': 'off',
      '@typescript-eslint/no-unnecessary-type-parameters': 'off',
    },
  },
  {
    // Tiptap gives an extension what it extends as `this.parent`, and in no other way.
    files: ['src/ui/formatting.ts'],
    rules: { 'unicorn/no-this-outside-of-class': 'off' },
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
    ignores: ['src/core/day.ts', ...TESTS],
    rules: { 'no-restricted-globals': ['error', 'Date'] },
  },
  {
    // The core must stay usable without React, Claude, or any tracker: it only imports itself.
    files: ['src/core/**'],
    ignores: TESTS,
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ regex: String.raw`^(?!\./)` }] }],
    },
  },
  {
    // The screens must work with any adapter. Only main.tsx picks one.
    files: ['src/ui/**'],
    ignores: [...TESTS, 'src/ui/testing.tsx'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['**/adapters/*'] }] },
  },
  {
    // An adapter may be used without this project's screens.
    files: ['src/adapters/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['react*', '**/ui/*'] }] },
  },
  {
    files: ['**/*.json'],
    ignores: ['**/package.json', 'package-lock.json'],
    languageOptions: { parser: jsoncParser },
  },
  {
    ...packageJson.recommended,
    rules: { ...packageJson.recommended.rules, 'package-json/order-properties': 'error' },
  },
  prettier,
  // After Prettier's, which switches it off: braces are not a matter of formatting.
  { files: TYPESCRIPT, rules: { curly: 'error' } },
)
