import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', '**/data/**', '**/*.generated.ts', '**/public/face-assets/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': ['warn', { fixStyle: 'inline-type-imports', disallowTypeAnnotations: false }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
  },
  // The database layer is asynchronous: a forgotten `await` on a query would silently skip a write (or a lock). Type-aware rules catch it.
  {
    files: ['backend/**/*.ts'],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { arguments: false, properties: false } }],
      '@typescript-eslint/await-thenable': 'error',
    },
  },
  {
    files: ['frontend/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'warn' },
  },
  // Dependency direction (docs/project-structure.md): frontend and backend import only from shared; shared imports neither; backend never imports frontend.
  ...[
    { files: ['backend/**/*.ts'], forbid: ['frontend'] },
    { files: ['frontend/**/*.{ts,tsx}'], forbid: ['backend'] },
    { files: ['shared/**/*.ts'], forbid: ['frontend', 'backend'] },
  ].map(({ files, forbid }) => ({
    files,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...(forbid.includes('frontend')
              ? [
                  {
                    group: ['@cashew/frontend', '**/frontend/**', '**/frontend'],
                    message: 'Only the frontend may import frontend code; share through shared/.',
                  },
                ]
              : []),
            ...(forbid.includes('backend')
              ? [
                  {
                    group: ['@cashew/backend', '**/backend/**', '**/backend'],
                    message: 'Only the backend may import backend code; share through shared/.',
                  },
                ]
              : []),
          ],
        },
      ],
    },
  })),
);
