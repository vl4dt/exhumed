// accessReportContext (access-parser task 25.1 follow-up): source.codepage for Access reports.

import { describe, expect, it } from 'vitest';
import type { AccessDatabase, AccessTable } from '../../src/access/types.js';
import { accessReportContext, accessTableToGeneric } from '../../src/report/access-adapter.js';
import { buildReportFromGeneric } from '../../src/report/build.js';
import { renderReportText } from '../../src/report/render.js';
import type { Report } from '../../src/report/types.js';

const table: AccessTable = {
  name: 'T',
  tableDefPage: 2,
  columns: [
    {
      index: 0,
      name: 'A',
      sourceType: 10,
      type: 'string',
      length: 10,
      decimals: 0,
      nullable: true,
    },
  ],
  rows: [{ deleted: false, values: ['x'] }],
  header: { declared: { recordCount: 1 }, computed: { recordCount: 1 } },
  diagnostics: [],
};

function database(
  engine: AccessDatabase['version']['engine'],
  encoding: AccessDatabase['encoding'],
): Pick<AccessDatabase, 'version' | 'encoding'> {
  return { version: { formatByte: 0, subVersionByte: 0, engine }, encoding };
}

function reportFor(db: Pick<AccessDatabase, 'version' | 'encoding'>): Report {
  return buildReportFromGeneric(
    accessTableToGeneric(table),
    { dbfByteLength: 100 },
    accessReportContext(table, db),
  );
}

describe('accessReportContext codepage', () => {
  it('reports a supported Jet3 header codepage as ACCESS_HEADER with no note', () => {
    const { source } = accessReportContext(
      table,
      database('JET3', { codepage: 437, textEncoding: 'CP437' }),
    );
    expect(source.codepage).toEqual({
      name: 'CP437',
      languageDriverByte: null,
      selection: 'ACCESS_HEADER',
      note: null,
    });
  });

  it('names the number and the CP1252 fallback when the Jet3 codepage is unsupported', () => {
    const { source } = accessReportContext(
      table,
      database('JET3', { codepage: 932, textEncoding: 'CP1252' }),
    );
    expect(source.codepage?.name).toBe('CP1252');
    expect(source.codepage?.selection).toBe('ACCESS_HEADER');
    expect(source.codepage?.note).toBe(
      'The code page number 932 in the file header is not supported. CP1252 was assumed.',
    );
  });

  it('does not treat a header codepage of 1252 as a fallback', () => {
    const { source } = accessReportContext(
      table,
      database('JET3', { codepage: 1252, textEncoding: 'CP1252' }),
    );
    expect(source.codepage?.note).toBeNull();
  });

  it('reports Jet4 and ACE text as ACCESS_UCS2', () => {
    for (const engine of ['JET4', 'ACE_2010'] as const) {
      const { source } = accessReportContext(
        table,
        database(engine, { codepage: 1252, textEncoding: 'UCS2' }),
      );
      expect(source.codepage?.name).toBe('UCS-2');
      expect(source.codepage?.languageDriverByte).toBeNull();
      expect(source.codepage?.selection).toBe('ACCESS_UCS2');
      expect(source.codepage?.note).toContain('No code page applies');
    }
  });

  it('keeps version.note about the engine only', () => {
    const known = accessReportContext(
      table,
      database('JET4', { codepage: 0, textEncoding: 'UCS2' }),
    );
    expect(known.source.version?.note).toBeNull();
    const unknown = accessReportContext(
      table,
      database('UNKNOWN', { codepage: 0, textEncoding: 'UCS2' }),
    );
    expect(unknown.source.version?.note).toContain('engine could not be determined');
  });
});

describe('renderReportText for Access codepage selections', () => {
  it('renders the Jet3 header codepage without a language driver byte', () => {
    const text = renderReportText(
      reportFor(database('JET3', { codepage: 437, textEncoding: 'CP437' })),
    );
    expect(text).toContain('Codepage: CP437, read from the Access file header');
    expect(text).not.toContain('language driver byte');
    expect(text).not.toContain('Codepage note:');
  });

  it('renders the unsupported Jet3 codepage note', () => {
    const text = renderReportText(
      reportFor(database('JET3', { codepage: 932, textEncoding: 'CP1252' })),
    );
    expect(text).toContain('Codepage: CP1252, read from the Access file header');
    expect(text).toContain('Codepage note: The code page number 932');
  });

  it('renders UCS-2 text encoding for Jet4', () => {
    const text = renderReportText(
      reportFor(database('JET4', { codepage: 1252, textEncoding: 'UCS2' })),
    );
    expect(text).toContain('Text encoding: UCS-2');
    expect(text).not.toContain('language driver byte');
  });

  it('still renders a DBF codepage line unchanged', () => {
    const report = reportFor(database('JET4', { codepage: 0, textEncoding: 'UCS2' }));
    const dbf: Report = {
      ...report,
      source: {
        ...report.source,
        format: 'DBF',
        codepage: {
          name: 'CP437',
          languageDriverByte: 3,
          selection: 'LANGUAGE_DRIVER',
          note: null,
        },
      },
    };
    expect(renderReportText(dbf)).toContain(
      'Codepage: CP437, language driver byte 3, selection LANGUAGE_DRIVER',
    );
  });
});
