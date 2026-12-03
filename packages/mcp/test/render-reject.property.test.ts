import { exhumeDbf } from '@exhumed/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { RenderInputSchema } from '../src/schemas.js';
import { arbDbfFixture } from './dbf-fixtures.js';

// Feature: mcp, Property 13: Schema-rejecting input never reaches Core
// **Validates: Requirements 2.1, 5.3, 7.2**
//
// Handlers receive only validated input, so rejection is asserted at the
// schema layer: a failed safeParse means handleRender is never called.

type Path = readonly (string | number)[];

/** Every path to a value inside `root`, excluding the root itself. */
function collectPaths(node: unknown, prefix: Path = []): Path[] {
  const out: Path[] = [];
  if (Array.isArray(node)) {
    node.forEach((child: unknown, i) => {
      const p = [...prefix, i];
      out.push(p, ...collectPaths(child, p));
    });
  } else if (typeof node === 'object' && node !== null) {
    for (const [k, child] of Object.entries(node)) {
      const p = [...prefix, k];
      out.push(p, ...collectPaths(child, p));
    }
  }
  return out;
}

function getAt(root: unknown, path: Path): unknown {
  let cur: unknown = root;
  for (const key of path) cur = (cur as Record<string | number, unknown>)[key];
  return cur;
}

function parentOf(root: unknown, path: Path): Record<string | number, unknown> {
  return getAt(root, path.slice(0, -1)) as Record<string | number, unknown>;
}

function wrongTypeFor(value: unknown): unknown {
  return typeof value === 'object' && value !== null ? 'junk' : { junk: true };
}

/** Valid reports taken from real parses, including damaged and empty input. */
const arbReport = fc.oneof(
  arbDbfFixture.map((fx) => exhumeDbf(fx.dbf, fx.memo).report),
  arbDbfFixture.chain((fx) =>
    fc.nat(fx.dbf.length).map((n) => exhumeDbf(fx.dbf.slice(0, n), fx.memo).report),
  ),
  fc.uint8Array({ maxLength: 200 }).map((b) => exhumeDbf(b, undefined).report),
);

/** Valid report with exactly one value removed or replaced by a wrong type. */
const arbMutatedReport = arbReport.chain((report) => {
  const base: unknown = structuredClone(report);
  const paths = collectPaths(base);
  return fc
    .tuple(fc.constantFrom(...paths), fc.constantFrom('drop', 'retype'))
    .map(([path, mode]) => {
      const copy: unknown = structuredClone(base);
      const parent = parentOf(copy, path);
      const key = path[path.length - 1] as string | number;
      if (mode === 'retype' || Array.isArray(parent)) {
        parent[key] = wrongTypeFor(parent[key]);
      } else {
        delete parent[key];
      }
      return { path, mode, input: { report: copy } };
    });
});

describe('Property 13: schema-rejecting input never reaches Core (render_report)', () => {
  it('accepts the unmutated report (control)', () => {
    fc.assert(
      fc.property(arbReport, (report) => {
        expect(RenderInputSchema.safeParse({ report }).success).toBe(true);
      }),
    );
  });

  it('rejects a report with exactly one field dropped or wrong-typed', () => {
    fc.assert(
      fc.property(arbMutatedReport, ({ input }) => {
        expect(RenderInputSchema.safeParse(input).success).toBe(false);
      }),
    );
  });

  it('rejects any schemaVersion other than 1', () => {
    fc.assert(
      fc.property(
        arbReport,
        fc.oneof(
          fc.integer().filter((n) => n !== 1),
          fc.string(),
          fc.constant(null),
        ),
        (report, version) => {
          const input = { report: { ...report, schemaVersion: version } };
          expect(RenderInputSchema.safeParse(input).success).toBe(false);
        },
      ),
    );
  });

  it('rejects input with the report missing or not an object', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant({}),
          fc.record({
            report: fc.oneof(fc.string(), fc.integer(), fc.constant(null), fc.array(fc.anything())),
          }),
        ),
        (input) => {
          expect(RenderInputSchema.safeParse(input).success).toBe(false);
        },
      ),
    );
  });

  it('rejects arbitrary JSON values', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (input) => {
        expect(RenderInputSchema.safeParse(input).success).toBe(false);
      }),
    );
  });

  it('rejects arbitrary JSON placed under the report key', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (report) => {
        expect(RenderInputSchema.safeParse({ report }).success).toBe(false);
      }),
    );
  });

  it('rejects a valid header-sized report whose nested arrays hold junk', () => {
    fc.assert(
      fc.property(
        arbReport,
        fc.constantFrom('columns', 'checks', 'diagnosticSummary', 'diagnostics'),
        fc.jsonValue().filter((v) => typeof v !== 'object' || v === null || Array.isArray(v)),
        (report, key, junk) => {
          const input = { report: { ...report, [key]: [junk] } };
          expect(RenderInputSchema.safeParse(input).success).toBe(false);
        },
      ),
    );
  });
});
