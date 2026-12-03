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
    files: ['packages/core/src/**/*.ts'],
    ignores: ['packages/core/src/bytes/**'],
    rules: {
      'no-restricted-syntax': ['error', throwBan, ...getterBans],
    },
  },
);
