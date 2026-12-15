import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

/** Custom rule: ban all comments except allowed directives and shebangs */
const noCommentsRule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow all comments except eslint directives, ts directives, and shebangs',
      recommended: true,
    },
    fixable: 'code',
    schema: [],
    messages: {
      unexpectedComment: 'Unexpected comment. Only eslint-disable, @ts-expect-error, @ts-ignore, and shebang comments are allowed.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;

    return {
      Program() {
        const comments = sourceCode.getAllComments();

        for (const comment of comments) {
          const value = comment.value.trim();

          // Allow shebang
          if (comment.type === 'Line' && (value.startsWith('!') || value.startsWith('#!'))) {
            continue;
          }

          // Allow eslint directives
          if (
            value.startsWith('eslint-disable') ||
            value.startsWith('eslint-enable') ||
            value.startsWith('eslint-disable-next-line')
          ) {
            continue;
          }

          // Allow TypeScript directives
          if (value.startsWith('@ts-expect-error') || value.startsWith('@ts-ignore')) {
            continue;
          }

          // Report all other comments
          context.report({
            loc: comment.loc,
            messageId: 'unexpectedComment',
            fix(fixer) {
              // Remove the comment and any trailing whitespace on the same line
              const start = comment.range[0];
              const end = comment.range[1];

              // For block comments, also remove leading whitespace on the same line if the comment is the only thing on the line
              // For line comments, remove the entire line if it's only a comment
              const textBefore = sourceCode.text.slice(0, start);
              const textAfter = sourceCode.text.slice(end);

              // Check if comment is on its own line (preceded only by whitespace or start of file)
              const isLineComment = comment.type === 'Line';
              const isOnlyOnLine = isLineComment && /^[\s]*$/.test(textBefore.split('\n').pop() ?? '');

              if (isOnlyOnLine) {
                // Find the start of the line
                const lineStart = textBefore.lastIndexOf('\n') + 1;
                return fixer.removeRange([lineStart, end + (textAfter.startsWith('\n') ? 1 : 0)]);
              }

              return fixer.removeRange([start, end]);
            },
          });
        }
      },
    };
  },
};

const noCommentsPlugin = {
  name: 'jobber',
  rules: {
    'no-comments': noCommentsRule,
  },
};

export default tseslint.config(
  // Global ignores
  {
    ignores: [
      'node_modules/',
      'dist/',
      'build/',
      'data/',
      'workspaces/*/data/',
      'workspaces/*/artifacts/',
      '.env',
      '*.db',
      '*.sqlite',
      '*.log',
      'coverage/',
      '.turbo/',
      'web/dist/',
    ],
  },

  // Base JS config
  js.configs.recommended,

  // TypeScript config for all TS/TSX files
  ...tseslint.configs.recommended,

  // React hooks for web/src
  {
    files: ['web/src/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },

  // Project-specific rules
  {
    files: ['src/**/*.ts', 'web/src/**/*.{ts,tsx}'],
    plugins: {
      jobber: noCommentsPlugin,
    },
    rules: {
      'jobber/no-comments': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'warn',
      '@typescript-eslint/no-misused-promises': 'warn',
    },
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // Config files - allow any comments (they're documentation)
  {
    files: ['*.config.{js,ts}', 'vitest.config.ts', 'vite.config.ts'],
    rules: {
      'jobber/no-comments': 'off',
    },
  },

  // Test files - allow comments for test documentation
  {
    files: ['tests/**/*.ts', '**/*.test.ts', '**/*.spec.ts'],
    rules: {
      'jobber/no-comments': 'off',
    },
  },

  // Demo/example files - allow comments
  {
    files: ['workspaces/example-*/**', 'src/server/demo.ts'],
    rules: {
      'jobber/no-comments': 'off',
    },
  }
);