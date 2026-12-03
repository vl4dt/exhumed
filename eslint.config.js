const tseslint = require('typescript-eslint');

const throwBan = {
  selector: 'ThrowStatement',
  message: 'Parsers never throw. Return a Diagnostic instead (tech.md rule 4).',
};

const getters = ['getUint8', 'getUint16', 'getUint32', 'getInt32', 'getFloat64', 'getBigInt64'];

const getterBans = getters.map((name) => ({
  selector: `CallExpression[callee.type='MemberExpression'][callee.property.name='${name}']`,
  message: `DataView.${name} is allowed only in src/bytes/. Use the bounds-checked readers.`,
}));

const coreFiles = ['packages/core/src/**/*.ts', 'packages/core/test/**/*.ts'];

module.exports = tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**'] },
  {
    files: coreFiles,
    extends: [tseslint.configs.base],
    rules: {
      'no-restricted-globals': [
        'error',
        ...['Buffer', 'TextDecoder', 'TextEncoder', 'process', 'window', 'document'].map(
          (name) => ({
            name,
            message: `${name} is not available in core (tech.md rule 2).`,
          }),
        ),
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [{ group: ['node:*'], message: 'node:* imports are forbidden in core.' }],
          paths: ['fs', 'path', 'buffer'].map((name) => ({
            name,
            message: `${name} is forbidden in core.`,
          })),
        },
      ],
      'no-restricted-syntax': ['error', throwBan],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': 'allow-with-description',
          minimumDescriptionLength: 10,
        },
      ],
    },
  },
  {
    // The SHA-256 oracle may import node:* (design.md, requirement 8.7). Nothing else is exempt.
    files: ['packages/core/test/oracle/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['fs', 'path', 'buffer'].map((name) => ({
            name,
            message: `${name} is forbidden in core.`,
          })),
        },
      ],
    },
  },
  {
    // CLI may import node:* built-ins, @exhumed/core, and relative paths (requirements 8.1, 8.4).
    // Tests additionally need the allowed dev dependencies.
    files: ['packages/cli/src/**/*.ts', 'packages/cli/test/**/*.ts'],
    extends: [tseslint.configs.base],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!node:|@exhumed/core$|\\.{1,2}(/|$)).*',
              message: 'cli may import only node:* built-ins, @exhumed/core, or relative paths.',
            },
          ],
        },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': 'allow-with-description',
          minimumDescriptionLength: 10,
        },
      ],
    },
  },
  {
    files: ['packages/cli/test/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!node:|@exhumed/core$|vitest$|fast-check$|\\.{1,2}(/|$)).*',
              message:
                'cli tests may import only node:*, @exhumed/core, vitest, fast-check, or relative paths.',
            },
          ],
        },
      ],
    },
  },
  {
    // MCP server may import node:* built-ins, @exhumed/core, the MCP SDK, zod, and relative paths.
    // Tests additionally need vitest and fast-check.
    files: ['packages/mcp/src/**/*.ts', 'packages/mcp/test/**/*.ts'],
    extends: [tseslint.configs.base],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex:
                '^(?!node:|@exhumed/core$|@modelcontextprotocol/sdk(/|$)|zod$|\\.{1,2}(/|$)).*',
              message:
                'mcp may import only node:* built-ins, @exhumed/core, @modelcontextprotocol/sdk, zod, or relative paths.',
            },
          ],
        },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': 'allow-with-description',
          minimumDescriptionLength: 10,
        },
      ],
    },
  },
  {
    files: ['packages/mcp/test/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex:
                '^(?!node:|@exhumed/core$|@modelcontextprotocol/sdk(/|$)|zod$|vitest$|fast-check$|eslint$|\\.{1,2}(/|$)).*',
              message:
                'mcp tests may import only node:*, @exhumed/core, the MCP SDK, zod, vitest, fast-check, eslint, or relative paths.',
            },
          ],
        },
      ],
    },
  },
  {
    // render.ts is pure formatting and must not touch the filesystem (requirement 5.4).
    // Options replace the block above, so the allow-list pattern is repeated.
    files: ['packages/mcp/src/tools/render.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['node:fs', 'node:fs/promises', 'node:path', 'fs', 'fs/promises', 'path'].map(
            (name) => ({
              name,
              message: `${name} is forbidden in tools/render.ts (requirement 5.4).`,
            }),
          ),
          patterns: [
            {
              regex:
                '^(?!node:|@exhumed/core$|@modelcontextprotocol/sdk(/|$)|zod$|\\.{1,2}(/|$)).*',
              message:
                'mcp may import only node:* built-ins, @exhumed/core, @modelcontextprotocol/sdk, zod, or relative paths.',
            },
          ],
        },
      ],
    },
  },
  {
    // Web app source may import @exhumed/core, react, react-dom (and subpaths such as
    // react-dom/client and react/jsx-runtime), and relative paths. Relative paths cover local
    // assets such as './tokens.css' and Vite suffixes such as './x?worker'. node:* and every
    // other package are forbidden (requirement 18.1). The typescript-eslint parser enables
    // JSX from the .tsx extension.
    files: ['packages/web/src/**/*.ts', 'packages/web/src/**/*.tsx'],
    extends: [tseslint.configs.base],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!@exhumed/core$|react(-dom)?(/|$)|\\.{1,2}(/|$)).*',
              message:
                'web src may import only @exhumed/core, react, react-dom, or relative paths (no node:* and no other packages).',
            },
          ],
        },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': 'allow-with-description',
          minimumDescriptionLength: 10,
        },
      ],
    },
  },
  {
    // Web tests and e2e may additionally use node:*, the test tooling, and playwright.
    files: ['packages/web/test/**/*.ts', 'packages/web/test/**/*.tsx', 'packages/web/e2e/**/*.ts'],
    extends: [tseslint.configs.base],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex:
                '^(?!node:|@exhumed/core$|react(-dom)?(/|$)|vitest(/|$)|fast-check$|@testing-library/(react|dom)$|jsdom$|axe-core$|playwright$|eslint$|\\.{1,2}(/|$)).*',
              message:
                'web tests may import only node:*, @exhumed/core, react, react-dom, vitest, fast-check, @testing-library/*, jsdom, axe-core, playwright, eslint, or relative paths.',
            },
          ],
        },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': 'allow-with-description',
          minimumDescriptionLength: 10,
        },
      ],
    },
  },
  {
    // Build and test-runner config files (vite.config.ts, vitest*.config.ts). They run in Node
    // at build time and import tooling packages, so imports are not restricted. The type rules
    // still apply.
    files: ['packages/*/*.config.ts'],
    extends: [tseslint.configs.base],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': 'allow-with-description',
          minimumDescriptionLength: 10,
        },
      ],
    },
  },
  {
    files: ['packages/core/src/**/*.ts'],
    ignores: ['packages/core/src/bytes/**'],
    rules: {
      'no-restricted-syntax': ['error', throwBan, ...getterBans],
    },
  },
);
