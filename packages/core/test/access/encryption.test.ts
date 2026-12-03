import { describe, expect, it } from 'vitest';
import { detectEncryption } from '../../src/access/encryption.js';
import type { DatabaseHeader } from '../../src/access/header.js';
import { parseDatabaseDefinitionPage } from '../../src/access/header.js';
import { makeSource } from '../../src/bytes/source.js';
import type { AccessEngine, AccessSpec } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

// Codes are compared as strings: the MDB_ codes are not yet registered in codes.ts.
const ENCRYPTED = 'MDB_DATABASE_ENCRYPTED';
const KEY_OFFSET = 0x3e;
const DESCRIPTOR_OFFSET = 0x299;

const ACE_ENGINES: readonly AccessEngine[] = ['ACE_2007', 'ACE_2010', 'ACE_2016', 'ACE_2019'];

type Overrides = Partial<Omit<AccessSpec, 'engine' | 'tables'>>;

function build(engine: AccessEngine, overrides: Overrides = {}): Uint8Array {
  return writeAccess({ engine, tables: [], ...overrides }).bytes;
}

/** Writes a little-endian u16 at 0x299 of a copy. Used where the writer refuses to (Jet, Unknown). */
function withDescriptorLength(bytes: Uint8Array, length: number): Uint8Array {
  const out = bytes.slice();
  new DataView(out.buffer).setUint16(DESCRIPTOR_OFFSET, length, true);
  return out;
}

function parseHeader(bytes: Uint8Array): DatabaseHeader {
  const parsed = parseDatabaseDefinitionPage(makeSource(bytes));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) {
    // Unreachable after the assertion above; narrows the type without a cast.
    return {
      engine: 'UNKNOWN',
      formatByte: 0,
      subVersionByte: 0,
      pageSize: 4096,
      databaseKey: 0,
      codepage: 0,
      officeEncryptionDescriptorLength: null,
    };
  }
  return parsed.value;
}

function detect(bytes: Uint8Array) {
  const src = makeSource(bytes);
  const header = parseHeader(bytes);
  return { header, check: detectEncryption(src, header) };
}

function expectRefusal(bytes: Uint8Array, offset: number): void {
  const { check } = detect(bytes);
  expect(check.encrypted).toBe(true);
  const d = check.refusalDiagnostic;
  expect(d).not.toBeNull();
  if (d === null) return;
  expect(d.code as string).toBe(ENCRYPTED);
  expect(d.offset).toBe(offset);
  expect(d.expected.length).toBeGreaterThan(0);
  expect(d.found.length).toBeGreaterThan(0);
}

function expectPass(bytes: Uint8Array): void {
  const { check } = detect(bytes);
  expect(check.encrypted).toBe(false);
  expect(check.refusalDiagnostic).toBeNull();
}

describe('database key at 0x3E (R3.1)', () => {
  it('zero-key Jet4 file is not encrypted', () => {
    expectPass(build('JET4'));
  });

  it('non-zero-key Jet4 file is refused at 0x3E', () => {
    expectRefusal(build('JET4', { databaseKey: 0x12345678 }), KEY_OFFSET);
  });

  it('non-zero-key Jet4 file with only the top key byte set is refused', () => {
    expectRefusal(build('JET4', { databaseKey: 0x80000000 }), KEY_OFFSET);
  });

  for (const engine of ACE_ENGINES) {
    it(`non-zero-key ${engine} file is refused at 0x3E`, () => {
      expectRefusal(build(engine, { databaseKey: 0x00000001 }), KEY_OFFSET);
    });
  }

  it('non-zero-key Unknown-engine file is refused at 0x3E', () => {
    const bytes = build('JET4', { formatByte: 0x04, databaseKey: 0xdeadbeef });
    expect(parseHeader(bytes).engine).toBe('UNKNOWN');
    expectRefusal(bytes, KEY_OFFSET);
  });

  it('zero-key Unknown-engine file is not encrypted', () => {
    const bytes = build('JET4', { formatByte: 0x04 });
    expect(parseHeader(bytes).engine).toBe('UNKNOWN');
    expectPass(bytes);
  });

  it('non-zero key is reported at 0x3E even when an Ace descriptor is also present', () => {
    expectRefusal(
      build('ACE_2010', { databaseKey: 7, officeEncryptionDescriptorLength: 32 }),
      KEY_OFFSET,
    );
  });
});

describe('Ace Office encryption descriptor at 0x299 (R3.2)', () => {
  for (const engine of ACE_ENGINES) {
    it(`${engine} file with a non-zero descriptor length is refused at 0x299`, () => {
      expectRefusal(build(engine, { officeEncryptionDescriptorLength: 40 }), DESCRIPTOR_OFFSET);
    });

    it(`${engine} file with a zero descriptor length is not encrypted`, () => {
      expectPass(build(engine, { officeEncryptionDescriptorLength: 0 }));
    });

    it(`${engine} file with the descriptor field absent is not encrypted`, () => {
      expectPass(build(engine));
    });
  }

  it('descriptor length of 1 is refused', () => {
    expectRefusal(build('ACE_2007', { officeEncryptionDescriptorLength: 1 }), DESCRIPTOR_OFFSET);
  });

  it('descriptor length with only the high byte set is refused', () => {
    const bytes = withDescriptorLength(build('ACE_2019'), 0x0100);
    expectRefusal(bytes, DESCRIPTOR_OFFSET);
  });
});

describe('Jet files ignore 0x299 (R3.2)', () => {
  it('Jet4 file with a non-zero value at 0x299 is not encrypted', () => {
    const bytes = withDescriptorLength(build('JET4'), 0x0040);
    const header = parseHeader(bytes);
    expect(header.officeEncryptionDescriptorLength).toBeNull();
    expectPass(bytes);
  });

  it('Jet3 file with a non-zero value at 0x299 is not encrypted', () => {
    // The writer does not emit Jet3 yet; a Jet3 header is a Jet4 file with format byte 0x00.
    const bytes = withDescriptorLength(build('JET4', { formatByte: 0x00 }), 0x0040);
    const header = parseHeader(bytes);
    expect(header.engine).toBe('JET3');
    expect(header.officeEncryptionDescriptorLength).toBeNull();
    expectPass(bytes);
  });

  it('Unknown-engine file with a non-zero value at 0x299 is not encrypted', () => {
    const bytes = withDescriptorLength(build('JET4', { formatByte: 0x04 }), 0x0040);
    expect(parseHeader(bytes).engine).toBe('UNKNOWN');
    expectPass(bytes);
  });
});

describe('header read-back of writer options', () => {
  for (const engine of ACE_ENGINES) {
    it(`${engine} descriptor length reads back as written`, () => {
      const header = parseHeader(build(engine, { officeEncryptionDescriptorLength: 123 }));
      expect(header.officeEncryptionDescriptorLength).toBe(123);
    });

    it(`${engine} absent descriptor reads back as zero`, () => {
      expect(parseHeader(build(engine)).officeEncryptionDescriptorLength).toBe(0);
    });
  }

  it('Jet4 descriptor length reads back as null', () => {
    expect(parseHeader(build('JET4')).officeEncryptionDescriptorLength).toBeNull();
  });

  it('Jet4 descriptor length stays null when the writer is asked for one', () => {
    // The writer ignores the option for Jet4 and records a problem.
    const written = writeAccess({
      engine: 'JET4',
      officeEncryptionDescriptorLength: 40,
      tables: [],
    });
    expect(written.problems.length).toBeGreaterThan(0);
    expect(parseHeader(written.bytes).officeEncryptionDescriptorLength).toBeNull();
  });

  const engines: readonly AccessEngine[] = ['JET4', ...ACE_ENGINES];
  for (const engine of engines) {
    for (const sub of [0x00, 0x01, 0x7f, 0xff]) {
      it(`${engine} sub-version byte 0x${sub.toString(16)} reads back as written`, () => {
        expect(parseHeader(build(engine, { subVersionByte: sub })).subVersionByte).toBe(sub);
      });
    }
  }

  it('sub-version byte defaults to zero', () => {
    expect(parseHeader(build('JET4')).subVersionByte).toBe(0);
  });
});
