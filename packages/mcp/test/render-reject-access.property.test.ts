import { exhumeDbf, renderAccessFileReportText, renderReportText } from '@exhumed/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import * as fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { RenderInputSchema } from '../src/schemas.js';
import { createServer } from '../src/server.js';
import { arbAccessFileReport } from './access-arbitraries.js';
import { arbDbfFixture } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: access-surfaces, Property 21: render_report rejects values that are neither report shape
// **Validates: Requirements 9.2**
//
// Rejection happens in RenderInputSchema (the server's input validation), so a failed safeParse
// means handleRender never runs. Both Core renderers are wrapped in spies to prove that nothing
// is rendered for rejected input, through the schema and through the real server.

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    renderReportText: vi.fn(actual.renderReportText),
    renderAccessFileReportText: vi.fn(actual.renderAccessFileReportText),
  };
});

type Path = readonly (string | number)[];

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

function wrongTypeFor(value: unknown): unknown {
  return typeof value === 'object' && value !== null ? 'junk' : { junk: true };
}

const arbDbfReport = arbDbfFixture.map((fx) => exhumeDbf(fx.dbf, fx.memo).report);

/** Valid Access report with exactly one value removed or replaced by a wrong type. */
const arbMutatedAccess = arbAccessFileReport.chain((report) => {
  const base: unknown = structuredClone(report);
  return fc
    .tuple(fc.constantFrom(...collectPaths(base)), fc.constantFrom('drop', 'retype'))
    .map(([path, mode]) => {
      const copy: unknown = structuredClone(base);
      const parent = getAt(copy, path.slice(0, -1)) as Record<string | number, unknown>;
      const key = path[path.length - 1] as string | number;
      if (mode === 'retype' || Array.isArray(parent)) {
        parent[key] = wrongTypeFor(parent[key]);
      } else {
        delete parent[key];
      }
      return copy;
    });
});

const arbBadVersion = fc.oneof(
  fc.integer().filter((n) => n !== 1 && n !== 2),
  fc.string(),
  fc.constant(null),
  fc.boolean(),
);

/** Values that are neither a valid Report nor a valid AccessFileReport. */
const arbRejected: fc.Arbitrary<unknown> = fc.oneof(
  fc.jsonValue(),
  arbMutatedAccess,
  fc.tuple(arbDbfReport, fc.constant(2)).map(([r, v]) => ({ ...r, schemaVersion: v })),
  fc.tuple(arbAccessFileReport, fc.constant(1)).map(([r, v]) => ({ ...r, schemaVersion: v })),
  fc.tuple(arbDbfReport, arbBadVersion).map(([r, v]) => ({ ...r, schemaVersion: v })),
  fc.tuple(arbAccessFileReport, arbBadVersion).map(([r, v]) => ({ ...r, schemaVersion: v })),
  arbDbfReport.map(({ schemaVersion: _v, ...rest }) => rest),
  arbAccessFileReport.map(({ schemaVersion: _v, ...rest }) => rest),
);

let client: Client;
let closeAll: () => Promise<void>;

beforeAll(async () => {
  const fake = createFakeDeps({}, { allowedRoot: '/root' });
  const server = createServer(fake.deps);
  client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  closeAll = async () => {
    await client.close();
    await server.close();
  };
});

afterAll(async () => {
  await closeAll();
});

beforeEach(() => {
  vi.mocked(renderReportText).mockClear();
  vi.mocked(renderAccessFileReportText).mockClear();
});

describe('Property 21: render_report rejects values that are neither report shape', () => {
  it('rejects every non-report value at the schema', () => {
    fc.assert(
      fc.property(arbRejected, (report) => {
        expect(RenderInputSchema.safeParse({ report }).success).toBe(false);
      }),
    );
  });

  it('rejects an Access report with one field dropped or wrong-typed', () => {
    fc.assert(
      fc.property(arbMutatedAccess, (report) => {
        expect(RenderInputSchema.safeParse({ report }).success).toBe(false);
      }),
    );
  });

  it('rejects schemaVersion 2 with a DBF body and schemaVersion 1 with an Access body', () => {
    fc.assert(
      fc.property(arbDbfReport, arbAccessFileReport, (dbf, access) => {
        expect(RenderInputSchema.safeParse({ report: { ...dbf, schemaVersion: 2 } }).success).toBe(
          false,
        );
        expect(
          RenderInputSchema.safeParse({ report: { ...access, schemaVersion: 1 } }).success,
        ).toBe(false);
      }),
    );
  });

  it('rejects schemaVersion 3 or a missing schemaVersion on either body', () => {
    fc.assert(
      fc.property(arbDbfReport, arbAccessFileReport, (dbf, access) => {
        for (const body of [dbf, access]) {
          const { schemaVersion: _v, ...missing } = body;
          expect(RenderInputSchema.safeParse({ report: missing }).success).toBe(false);
          expect(
            RenderInputSchema.safeParse({ report: { ...body, schemaVersion: 3 } }).success,
          ).toBe(false);
        }
      }),
    );
  });

  it('accepts both valid shapes (control)', () => {
    fc.assert(
      fc.property(arbDbfReport, arbAccessFileReport, (dbf, access) => {
        expect(RenderInputSchema.safeParse({ report: dbf }).success).toBe(true);
        expect(RenderInputSchema.safeParse({ report: access }).success).toBe(true);
      }),
    );
  });

  it('calls neither renderer when the server receives a rejected value', async () => {
    await fc.assert(
      fc.asyncProperty(arbRejected, async (report) => {
        const outcome = await client
          .callTool({ name: 'render_report', arguments: { report: report as never } })
          .then((r) => r.isError === true)
          .catch(() => true);
        expect(outcome).toBe(true);
        expect(renderReportText).not.toHaveBeenCalled();
        expect(renderAccessFileReportText).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });
});
