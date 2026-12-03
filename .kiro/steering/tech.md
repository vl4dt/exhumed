# Tech

## Hard constraints

1. `packages/core` has zero runtime dependencies. Its `dependencies` stays
   empty. Dev dependencies are fine.
2. Core uses `Uint8Array` and `DataView` only. Never `Buffer`. Never import
   `node:*`, `fs`, `path`, `process`, or use DOM globals. Core must run
   unchanged in browsers, Node, and edge runtimes.
3. TypeScript `strict: true`. No `any`, no `as any`, no `@ts-ignore`. Use
   `unknown` and narrow it. `@ts-expect-error` needs a comment saying why.
4. Parsers never throw. No `throw`, and no call that can throw (e.g.
   `TextDecoder` with `fatal: true`) outside a try/catch that converts the
   failure to a Diagnostic. Every public parser returns `ParseResult`.
5. Scope is `.dbf` + memo and `.mdb`/`.accdb` read-only. Do not add other
   formats.

## Types (`packages/core/src/result.ts`)

```ts
export type ParseResult<T> =
  | { ok: true; value: T; warnings: Diagnostic[] }
  | { ok: false; error: Diagnostic; warnings: Diagnostic[] };

export interface Diagnostic {
  code: string;     // stable SCREAMING_SNAKE, e.g. DBF_HEADER_TRUNCATED
  message: string;  // human-readable, dry
  offset: number;   // byte offset into the input where the problem starts
  expected: string; // what the format requires
  found: string;    // what the buffer contained
}
```

- Codes are public API. Never rename or reuse one. Prefix by format: `DBF_`,
  `MEMO_`, `MDB_`. Register each in `src/codes.ts`.
- Fill all five fields on every diagnostic. `offset` is absolute within the
  original input, never relative to a sub-slice.
- Warning: output was produced but may be wrong. Error: no usable output.
  Do not return an error when partial output is possible.

## Module boundaries

```
packages/core   pure parsers, normalization, verification report. No I/O.
packages/cli    reads files, calls core, writes output. Node only.
packages/mcp    MCP server wrapping core. Node only.
packages/web    browser app. Reads File -> Uint8Array, calls core.
```

- Dependencies point toward core only. Core imports nothing from siblings.
- I/O, argument parsing, and rendering live outside core.
- Core takes bytes in and returns data out. A memo sidecar is passed as a
  second `Uint8Array`; core never looks for files.
- All surfaces share the report schema from core. Do not fork it.

## Allowed dependencies

- core runtime: none.
- Dev (all packages): `typescript`, `vitest`, `fast-check`, `eslint`,
  `typescript-eslint`, `prettier`.
- Dev (`packages/core` only, for golden-file tests in browser and edge
  runtimes): `@vitest/browser`, `@vitest/browser-playwright`, `playwright`,
  `@edge-runtime/vm`.
- cli: Node built-ins, plus core.
- mcp: `@modelcontextprotocol/sdk`, `zod`, plus core.
- web: Vite + React. Runtime: `react`, `react-dom`. Dev: `vite`,
  `@vitejs/plugin-react`, `@types/react`, `@types/react-dom`, `jsdom`,
  `@testing-library/react`, `@testing-library/dom`, `playwright` (also in
  `packages/web`, for the e2e smoke test), `axe-core`, `@types/node`.
  Anything else: ask first.

Anything not listed requires asking the user first.
