import { describe, expect, it } from 'vitest';
import { parseDatabaseDefinitionPage } from '../../src/access/header.js';
import { makeSource } from '../../src/bytes/source.js';
import type { Diagnostic } from '../../src/result.js';
import type { AccessEngine } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

// Codes are compared as strings: the MDB_ codes are not yet registered in codes.ts.
const TRUNCATED = 'MDB_HEADER_TRUNCATED';
const UNRECOGNIZED = 'MDB_ENGINE_UNRECOGNIZED';
const VERSION_UNKNOWN = 'MDB_VERSION_UNKNOWN';

function valid(engine: AccessEngine, formatByte?: number): Uint8Array {
  const spec =
    formatByte === undefined ? { engine, tables: [] } : { engine, formatByte, tables: [] };
  return writeAccess(spec).bytes;
}

function jet3(extra: { codepage?: number; databaseKey?: number } = {}): Uint8Array {
  return writeAccess({ engine: 'JET3', tables: [], ...extra }).bytes;
}

function parse(bytes: Uint8Array) {
  return parseDatabaseDefinitionPage(makeSource(bytes));
}

function codes(list: Diagnostic[]): string[] {
  return list.map((d) => d.code as string);
}

function errorCode(bytes: Uint8Array): string | null {
  const r = parse(bytes);
  return r.ok ? null : (r.error.code as string);
}

function withName(bytes: Uint8Array, name: string): Uint8Array {
  const out = bytes.slice();
  for (let i = 0; i < 15; i++) {
    out[4 + i] = i < name.length ? name.charCodeAt(i) : 0;
  }
  return out;
}

describe('truncated database definition page', () => {
  it('zero-byte input is HEADER_TRUNCATED', () => {
    expect(errorCode(new Uint8Array(0))).toBe(TRUNCATED);
  });

  it('one-byte input is HEADER_TRUNCATED', () => {
    expect(errorCode(Uint8Array.of(0x00))).toBe(TRUNCATED);
  });

  it('input ending before the sub-version byte is HEADER_TRUNCATED', () => {
    expect(errorCode(valid('JET4').slice(0, 20))).toBe(TRUNCATED);
  });

  it('input ending just after the sub-version byte is HEADER_TRUNCATED', () => {
    expect(errorCode(valid('JET4').slice(0, 21))).toBe(TRUNCATED);
  });

  it('Jet4 file one byte short of a 4096-byte page is HEADER_TRUNCATED', () => {
    expect(errorCode(valid('JET4').slice(0, 4095))).toBe(TRUNCATED);
  });

  it('Jet3 file one byte short of a 2048-byte page is HEADER_TRUNCATED', () => {
    expect(errorCode(jet3().slice(0, 2047))).toBe(TRUNCATED);
  });

  it('Jet3 file cut to exactly one 2048-byte page still parses', () => {
    const r = parse(jet3().slice(0, 2048));
    expect(r.ok).toBe(true);
  });
});

describe('engine name mismatch', () => {
  const base = valid('JET4');

  it('all-NUL engine name is ENGINE_UNRECOGNIZED', () => {
    expect(errorCode(withName(base, ''))).toBe(UNRECOGNIZED);
  });

  it('lowercase engine name is ENGINE_UNRECOGNIZED', () => {
    expect(errorCode(withName(base, 'standard jet db'))).toBe(UNRECOGNIZED);
  });

  it('engine name with a wrong last byte is ENGINE_UNRECOGNIZED', () => {
    expect(errorCode(withName(base, 'Standard Jet DC'))).toBe(UNRECOGNIZED);
  });

  it('unrelated engine name is ENGINE_UNRECOGNIZED', () => {
    expect(errorCode(withName(base, 'Standard FoxDB!'))).toBe(UNRECOGNIZED);
  });

  it('engine name shifted one byte right is ENGINE_UNRECOGNIZED', () => {
    const shifted = base.slice();
    shifted.copyWithin(5, 4, 19);
    shifted[4] = 0x20;
    expect(errorCode(shifted)).toBe(UNRECOGNIZED);
  });

  it('Standard ACE DB name is accepted', () => {
    expect(parse(valid('ACE_2010')).ok).toBe(true);
  });

  it('Standard Jet DB name is accepted', () => {
    expect(parse(valid('JET4')).ok).toBe(true);
  });
});

describe('Jet3 126-byte header mask', () => {
  const REGION_END = 0x18 + 126;

  it('recovers codepage 1252 and key 0 from default writer output', () => {
    const r = parse(jet3());
    expect(r.ok && r.value.codepage).toBe(1252);
    expect(r.ok && r.value.databaseKey).toBe(0);
  });

  it('recovers a non-default codepage and a non-zero database key', () => {
    const r = parse(jet3({ codepage: 1251, databaseKey: 0xdeadbeef }));
    expect(r.ok && r.value.codepage).toBe(1251);
    expect(r.ok && r.value.databaseKey).toBe(0xdeadbeef);
  });

  it('leaves the two bytes after the 126-byte mask unmasked in the file', () => {
    // Masking all 128 bytes would store the key bytes (0x62, 0xd4) there instead of the
    // zero filler the writer leaves.
    const bytes = jet3();
    expect(bytes[REGION_END]).toBe(0x00);
    expect(bytes[REGION_END + 1]).toBe(0x00);
  });

  it('does not change the result when the two bytes after the mask change', () => {
    const base = parse(jet3({ codepage: 1250, databaseKey: 0x01020304 }));
    const changed = jet3({ codepage: 1250, databaseKey: 0x01020304 });
    changed[REGION_END] = 0xaa;
    changed[REGION_END + 1] = 0x55;
    expect(parse(changed)).toEqual(base);
  });
});

describe('format byte', () => {
  const engines: [AccessEngine, number][] = [
    ['JET4', 0x01],
    ['ACE_2007', 0x02],
    ['ACE_2010', 0x03],
    ['ACE_2016', 0x05],
    ['ACE_2019', 0x06],
  ];

  it.each(engines)('%s writer output is detected with no warnings', (engine, byte) => {
    const r = parse(valid(engine));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.engine).toBe(engine);
      expect(r.value.formatByte).toBe(byte);
      expect(r.warnings).toEqual([]);
    }
  });

  it('format byte 0x00 is JET3 with a 2048-byte page and no warnings', () => {
    const r = parse(jet3());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.engine).toBe('JET3');
      expect(r.value.pageSize).toBe(2048);
      expect(r.warnings).toEqual([]);
    }
  });

  it('Jet3 writer output is detected as JET3 with format byte 0x00', () => {
    const r = parse(jet3());
    expect(r.ok && r.value.formatByte).toBe(0x00);
    expect(r.ok && r.value.engine).toBe('JET3');
  });

  it('the other engines use a 4096-byte page', () => {
    for (const [engine] of engines) {
      const r = parse(valid(engine));
      expect(r.ok && r.value.pageSize).toBe(4096);
    }
  });

  it.each([0x04, 0x07, 0x7f, 0xff])('unrecognized format byte 0x%s is VERSION_UNKNOWN', (byte) => {
    const r = parse(valid('JET4', byte));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.engine).toBe('UNKNOWN');
      expect(r.value.formatByte).toBe(byte);
      expect(r.value.pageSize).toBe(4096);
      expect(codes(r.warnings)).toEqual([VERSION_UNKNOWN]);
    }
  });

  it('unrecognized format byte on a truncated file reports HEADER_TRUNCATED', () => {
    const r = parse(valid('JET4', 0x04).slice(0, 100));
    expect(r.ok).toBe(false);
    expect(r.ok ? null : r.error.code).toBe(TRUNCATED);
  });
});
