import { describe, expect, it } from 'vitest';
import {
  decodeOleColumn,
  makeMemoDecoder,
  parseLongValueHeader,
  resolveLongValue,
} from '../../src/access/columns/longvalue.js';
import { pageAt } from '../../src/access/page.js';
import type { ColumnDecodeInput, ColumnDecodeResult } from '../../src/access/rows.js';
import { makeSource } from '../../src/bytes/source.js';
import type { Source } from '../../src/bytes/source.js';
import {
  LvalPagePool,
  buildLongValue,
  encodeLongValueHeader,
  encodeLongValuePointer,
  type LvalRowLocation,
} from '../access-writer/longvalue.js';
import { enginePageSize, type AccessEngine, type LongValueSpec } from '../access-writer/model.js';

// Unit tests for Long_Value resolution (R11.1 to R11.6). Content pages come from the test
// writer's Lval pool. Damage is applied to the finished file bytes or to hand-placed rows.
// Each example is named after the quirk it covers.

const DATA_PAGE = 1;
/** Where the in-row header starts inside the data page, so offset 0 cannot hide an offset bug. */
const DATA_START = 16;
const FIRST_LVAL_PAGE = 2;

interface World {
  readonly src: Source;
  readonly fmt: { engine: AccessEngine; pageSize: 2048 | 4096 };
  readonly header: Uint8Array;
  readonly tail: Uint8Array;
  /** Absolute file offset of the in-row header. */
  readonly offset: number;
  readonly input: ColumnDecodeInput;
}

interface Built {
  readonly header: Uint8Array;
  readonly inlineTail: Uint8Array;
}

/**
 * Lays out page 0 (blank), page 1 (the data page holding the in-row bytes), then the Lval pages
 * the pool produced. `patch` edits the finished file before it is read.
 */
function world(
  engine: AccessEngine,
  build: (pool: LvalPagePool) => Built,
  patch?: (file: Uint8Array, pageSize: number) => void,
): World {
  const pageSize = enginePageSize(engine);
  let next = FIRST_LVAL_PAGE;
  const pool = new LvalPagePool(engine, () => next++);
  const built = build(pool);
  const pages = pool.buildPages();
  const file = new Uint8Array(pageSize * (FIRST_LVAL_PAGE + pages.length));
  file.set(built.header, pageSize * DATA_PAGE + DATA_START);
  file.set(built.inlineTail, pageSize * DATA_PAGE + DATA_START + built.header.length);
  for (const p of pages) file.set(p.bytes, pageSize * p.pageNumber);
  if (patch !== undefined) patch(file, pageSize);
  const src = makeSource(file);
  const page = pageAt(src, pageSize, DATA_PAGE);
  if (page === null) return expect.fail('the data page must exist');
  const fmt = { engine, pageSize };
  return {
    src,
    fmt,
    header: built.header,
    tail: built.inlineTail,
    offset: pageSize * DATA_PAGE + DATA_START,
    input: {
      src,
      page,
      header: fmt,
      row: { start: 0, end: page.bytes.length },
      data: { start: DATA_START, end: DATA_START + built.header.length + built.inlineTail.length },
      inRow: true,
      maskBit: true,
    },
  };
}

function spec(
  form: LongValueSpec['form'],
  bytes: Uint8Array,
  extra: Partial<LongValueSpec> = {},
): LongValueSpec {
  return { form, bytes, ...extra };
}

/** Deterministic non-trivial content. */
function pattern(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 7 + 1) & 0xff;
  return out;
}

/** Builds a Long_Value of the given form through the test writer. */
function encoded(
  form: LongValueSpec['form'],
  bytes: Uint8Array,
  extra: Partial<LongValueSpec> = {},
) {
  return (pool: LvalPagePool): Built => buildLongValue(spec(form, bytes, extra), pool);
}

/** Resolves the world's in-row header with resolveLongValue. */
function resolve(w: World) {
  const lvh = parseLongValueHeader(w.header);
  if (lvh === null) return expect.fail('the header must parse');
  return resolveLongValue(w.src, w.fmt, w.offset, lvh, w.tail);
}

function codesOf(r: { diagnostics: { code: string }[] }): string[] {
  return r.diagnostics.map((d) => d.code as string);
}

function utf16le(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) & 0xff;
    out[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return out;
}

/** Places a chain of rows by hand. The last row's next pointer is `lastNext`. */
function placeChain(
  pool: LvalPagePool,
  chunks: readonly Uint8Array[],
  lastNext: (first: LvalRowLocation, all: LvalRowLocation[]) => number = () => 0,
): LvalRowLocation[] {
  const locs: LvalRowLocation[] = [];
  for (const chunk of chunks) {
    const loc = pool.place(4 + chunk.length);
    if (loc === null) return expect.fail('the row must fit');
    locs.push(loc);
  }
  const first = locs[0];
  if (first === undefined) return expect.fail('at least one row');
  locs.forEach((loc, i) => {
    const chunk = chunks[i] ?? new Uint8Array(0);
    const row = new Uint8Array(4 + chunk.length);
    const n = locs[i + 1];
    const pointer =
      n === undefined ? lastNext(first, locs) : encodeLongValuePointer(n.pageNumber, n.rowNumber);
    new DataView(row.buffer).setUint32(0, pointer >>> 0, true);
    row.set(chunk, 4);
    pool.setRow(loc, row);
  });
  return locs;
}

function pointerTo(loc: LvalRowLocation): number {
  return encodeLongValuePointer(loc.pageNumber, loc.rowNumber);
}

describe('parseLongValueHeader', () => {
  it('splits the length and tag, and the page and row of the pointer', () => {
    const bytes = encodeLongValueHeader(
      0x40,
      0x123456,
      encodeLongValuePointer(0x010203, 5),
      0xdead,
    );
    const lvh = parseLongValueHeader(bytes);
    expect(lvh).toEqual({
      length: 0x123456,
      typeTag: 0x40,
      pointerPageNumber: 0x010203,
      pointerRowNumber: 5,
    });
  });

  it('reads the three defined tags and keeps 30 bits of length', () => {
    expect(parseLongValueHeader(encodeLongValueHeader(0x80, 7))?.typeTag).toBe(0x80);
    expect(parseLongValueHeader(encodeLongValueHeader(0x00, 7))?.typeTag).toBe(0x00);
    expect(parseLongValueHeader(encodeLongValueHeader(0x00, 0x3fffffff))?.length).toBe(0x3fffffff);
  });

  it('write stamp is ignored', () => {
    const a = parseLongValueHeader(encodeLongValueHeader(0x80, 3, 0, 0));
    const b = parseLongValueHeader(encodeLongValueHeader(0x80, 3, 0, 0xffffffff));
    expect(a).toEqual(b);
  });

  it('tag bits 0b11 is not a defined form', () => {
    expect(parseLongValueHeader(encodeLongValueHeader(0xc0, 3))).toBeNull();
  });

  it('eleven-byte header is too short', () => {
    expect(parseLongValueHeader(encodeLongValueHeader(0x80, 3).subarray(0, 11))).toBeNull();
  });
});

describe('resolveLongValue forms', () => {
  it('inline: bytes follow the header inside the row', () => {
    const content = pattern(40);
    const w = world('JET4', encoded('inline', content));
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(content));
    expect(r.diagnostics).toEqual([]);
  });

  it('inline: bytes past the declared length are not part of the value', () => {
    const w = world('JET4', (pool) => {
      const b = buildLongValue(spec('inline', pattern(10)), pool);
      return { header: encodeLongValueHeader(0x80, 6), inlineTail: b.inlineTail };
    });
    expect(Array.from(resolve(w).bytes)).toEqual(Array.from(pattern(10).subarray(0, 6)));
  });

  it('single: one Lval_Page row holds exactly the content', () => {
    const content = pattern(300);
    const w = world('JET4', encoded('single', content));
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(content));
    expect(r.diagnostics).toEqual([]);
  });

  it('single: Jet3 page layout', () => {
    const content = pattern(200);
    const w = world('JET3', encoded('single', content));
    expect(Array.from(resolve(w).bytes)).toEqual(Array.from(content));
  });

  it('chained: two links on one page', () => {
    const content = pattern(100);
    const w = world('JET4', encoded('chained', content, { chunkSizes: [60, 40] }));
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(content));
    expect(r.diagnostics).toEqual([]);
  });

  it('chained: three links spread over two Lval_Pages', () => {
    const content = pattern(4500);
    const w = world('JET4', encoded('chained', content, { chunkSizes: [1500] }));
    expect(w.src.length).toBe(4096 * 4);
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(content));
    expect(r.diagnostics).toEqual([]);
  });

  it('chained: Jet3 page layout with four links', () => {
    const content = pattern(1200);
    const w = world('JET3', encoded('chained', content, { chunkSizes: [400, 300, 300, 200] }));
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(content));
    expect(r.diagnostics).toEqual([]);
  });

  it('returned bytes are a copy of the file bytes', () => {
    const w = world('JET4', encoded('single', pattern(20)));
    const r = resolve(w);
    const before = Array.from(r.bytes);
    new Uint8Array(w.src.bytes.buffer).fill(0xee);
    expect(Array.from(r.bytes)).toEqual(before);
  });
});

describe('resolveLongValue truncation', () => {
  it('declared length larger than inline data reports the gathered length', () => {
    const w = world('JET4', encoded('inline', pattern(10), { declaredLength: 25 }));
    const r = resolve(w);
    expect(r.bytes.length).toBe(10);
    expect(codesOf(r)).toEqual(['MDB_LONG_VALUE_TRUNCATED']);
    const d = r.diagnostics[0];
    expect(d?.offset).toBe(w.offset);
    expect(d?.expected).toBe('25 bytes');
    expect(d?.found).toBe('10 bytes');
  });

  it('declared length larger than a single row keeps the row bytes', () => {
    const w = world('JET4', encoded('single', pattern(50), { declaredLength: 80 }));
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(pattern(50)));
    expect(r.diagnostics[0]?.expected).toBe('80 bytes');
    expect(r.diagnostics[0]?.found).toBe('50 bytes');
  });

  it('declared length smaller than the row is a prefix with no diagnostic', () => {
    const w = world('JET4', encoded('single', pattern(50), { declaredLength: 20 }));
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(pattern(50).subarray(0, 20)));
    expect(r.diagnostics).toEqual([]);
  });

  it('chain whose declared length exceeds its data ends at the zero pointer', () => {
    const w = world(
      'JET4',
      encoded('chained', pattern(100), { chunkSizes: [60, 40], declaredLength: 250 }),
    );
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(pattern(100)));
    expect(codesOf(r)).toEqual(['MDB_LONG_VALUE_TRUNCATED']);
    expect(r.diagnostics[0]?.offset).toBe(w.offset);
    expect(r.diagnostics[0]?.expected).toBe('250 bytes');
    expect(r.diagnostics[0]?.found).toBe('100 bytes');
  });

  it('chain longer than the declared length stops once the length is reached', () => {
    const w = world(
      'JET4',
      encoded('chained', pattern(100), { chunkSizes: [60, 40], declaredLength: 70 }),
    );
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(pattern(100).subarray(0, 70)));
    expect(r.diagnostics).toEqual([]);
  });

  it('chain that loops back to its first row stops at the repeat', () => {
    const w = world('JET4', (pool) => {
      const locs = placeChain(pool, [pattern(6), pattern(5)], (first) => pointerTo(first));
      const first = locs[0];
      if (first === undefined) return expect.fail('first row');
      return {
        header: encodeLongValueHeader(0x00, 500, pointerTo(first)),
        inlineTail: new Uint8Array(0),
      };
    });
    const r = resolve(w);
    expect(r.bytes.length).toBe(11);
    expect(codesOf(r)).toEqual(['MDB_LONG_VALUE_TRUNCATED']);
    expect(r.diagnostics[0]?.expected).toBe('500 bytes');
    expect(r.diagnostics[0]?.found).toBe('11 bytes');
  });

  it('row that points at itself yields one chunk', () => {
    const w = world('JET4', (pool) => {
      const locs = placeChain(pool, [pattern(9)], (first) => pointerTo(first));
      const first = locs[0];
      if (first === undefined) return expect.fail('first row');
      return {
        header: encodeLongValueHeader(0x00, 90, pointerTo(first)),
        inlineTail: new Uint8Array(0),
      };
    });
    const r = resolve(w);
    expect(r.bytes.length).toBe(9);
    expect(r.diagnostics[0]?.found).toBe('9 bytes');
  });

  it('chain of empty rows is cut at the declared length in links', () => {
    const w = world('JET4', (pool) => {
      const locs = placeChain(
        pool,
        Array.from({ length: 10 }, () => new Uint8Array(0)),
      );
      const first = locs[0];
      if (first === undefined) return expect.fail('first row');
      return {
        header: encodeLongValueHeader(0x00, 3, pointerTo(first)),
        inlineTail: new Uint8Array(0),
      };
    });
    const r = resolve(w);
    expect(r.bytes.length).toBe(0);
    expect(codesOf(r)).toEqual(['MDB_LONG_VALUE_TRUNCATED']);
    expect(r.diagnostics[0]?.expected).toBe('3 bytes');
    expect(r.diagnostics[0]?.found).toBe('0 bytes');
  });

  it('next pointer past the end of the file keeps the earlier links', () => {
    const w = world('JET4', (pool) => {
      const locs = placeChain(pool, [pattern(30), pattern(30)], () =>
        encodeLongValuePointer(9000, 0),
      );
      const first = locs[0];
      if (first === undefined) return expect.fail('first row');
      return {
        header: encodeLongValueHeader(0x00, 60, pointerTo(first)),
        inlineTail: new Uint8Array(0),
      };
    });
    const r = resolve(w);
    expect(r.bytes.length).toBe(60);
    expect(r.diagnostics).toEqual([]);
  });

  it('next pointer past the end of the file with data still owed reports the gathered bytes', () => {
    const w = world('JET4', (pool) => {
      const locs = placeChain(pool, [pattern(30), pattern(30)], () =>
        encodeLongValuePointer(9000, 0),
      );
      const first = locs[0];
      if (first === undefined) return expect.fail('first row');
      return {
        header: encodeLongValueHeader(0x00, 100, pointerTo(first)),
        inlineTail: new Uint8Array(0),
      };
    });
    const r = resolve(w);
    expect(r.bytes.length).toBe(60);
    expect(r.diagnostics[0]?.expected).toBe('100 bytes');
    expect(r.diagnostics[0]?.found).toBe('60 bytes');
  });

  it('third link on a page of the wrong type ends the chain at two links', () => {
    const w = world(
      'JET4',
      encoded('chained', pattern(4500), { chunkSizes: [1500] }),
      (file, size) => {
        file[3 * size] = 0x03;
      },
    );
    const r = resolve(w);
    expect(Array.from(r.bytes)).toEqual(Array.from(pattern(3000)));
    expect(codesOf(r)).toEqual(['MDB_LONG_VALUE_TRUNCATED']);
    expect(r.diagnostics[0]?.expected).toBe('4500 bytes');
    expect(r.diagnostics[0]?.found).toBe('3000 bytes');
  });

  it('third link on a page missing the LVAL signature ends the chain at two links', () => {
    const w = world(
      'JET4',
      encoded('chained', pattern(4500), { chunkSizes: [1500] }),
      (file, size) => {
        file.fill(0, 3 * size + 4, 3 * size + 8);
      },
    );
    const r = resolve(w);
    expect(r.bytes.length).toBe(3000);
    expect(r.diagnostics[0]?.found).toBe('3000 bytes');
  });

  it('single row on a page of the wrong type yields no bytes', () => {
    const w = world('JET4', encoded('single', pattern(30)), (file, size) => {
      file[FIRST_LVAL_PAGE * size] = 0x02;
    });
    const r = resolve(w);
    expect(r.bytes.length).toBe(0);
    expect(r.diagnostics[0]?.found).toBe('0 bytes');
  });

  it('single row on a page missing the LVAL signature yields no bytes', () => {
    const w = world('JET4', encoded('single', pattern(30)), (file, size) => {
      file[FIRST_LVAL_PAGE * size + 7] = 0x4d;
    });
    const r = resolve(w);
    expect(r.bytes.length).toBe(0);
    expect(codesOf(r)).toEqual(['MDB_LONG_VALUE_TRUNCATED']);
  });

  it('single pointer past the end of the file yields no bytes', () => {
    const w = world('JET4', () => ({
      header: encodeLongValueHeader(0x40, 12, encodeLongValuePointer(500, 0)),
      inlineTail: new Uint8Array(0),
    }));
    const r = resolve(w);
    expect(r.bytes.length).toBe(0);
    expect(r.diagnostics[0]?.expected).toBe('12 bytes');
    expect(r.diagnostics[0]?.found).toBe('0 bytes');
  });

  it('single pointer naming a row the page does not hold yields no bytes', () => {
    const w = world('JET4', (pool) => {
      const b = buildLongValue(spec('single', pattern(30)), pool);
      return {
        header: encodeLongValueHeader(0x40, 30, encodeLongValuePointer(FIRST_LVAL_PAGE, 9)),
        inlineTail: b.inlineTail,
      };
    });
    expect(resolve(w).bytes.length).toBe(0);
  });

  it('chained pointer of zero with a declared length yields no bytes', () => {
    const w = world('JET4', () => ({
      header: encodeLongValueHeader(0x00, 8, 0),
      inlineTail: new Uint8Array(0),
    }));
    const r = resolve(w);
    expect(r.bytes.length).toBe(0);
    expect(r.diagnostics[0]?.found).toBe('0 bytes');
  });
});

describe('decodeOleColumn', () => {
  it('returns assembled bytes for a chain', () => {
    const content = pattern(2500);
    const w = world('JET4', encoded('chained', content, { chunkSizes: [1000] }));
    const r = decodeOleColumn(w.input);
    expect(r.value).toBeInstanceOf(Uint8Array);
    expect(Array.from(r.value as Uint8Array)).toEqual(Array.from(content));
    expect(r.diagnostics).toEqual([]);
  });

  it('truncated chain still returns the bytes found, with the truncation code', () => {
    const w = world(
      'JET4',
      encoded('chained', pattern(100), { chunkSizes: [60, 40], declaredLength: 150 }),
    );
    const r = decodeOleColumn(w.input);
    expect((r.value as Uint8Array).length).toBe(100);
    expect(codesOf(r)).toEqual(['MDB_LONG_VALUE_TRUNCATED']);
    expect(r.diagnostics[0]?.offset).toBe(w.offset);
  });

  it('tag 0b11 gives null and MDB_ROW_BOUNDS_INVALID at the header', () => {
    const w = world('JET4', () => ({
      header: encodeLongValueHeader(0xc0, 4),
      inlineTail: new Uint8Array(4),
    }));
    const r = decodeOleColumn(w.input);
    expect(r.value).toBeNull();
    expect(codesOf(r)).toEqual(['MDB_ROW_BOUNDS_INVALID']);
    expect(r.diagnostics[0]?.offset).toBe(w.offset);
    expect(r.diagnostics[0]?.found).toBe('type tag 0xC0');
  });

  it('column area shorter than twelve bytes gives null and MDB_ROW_BOUNDS_INVALID', () => {
    const w = world('JET4', () => ({
      header: encodeLongValueHeader(0x80, 4).subarray(0, 7),
      inlineTail: new Uint8Array(0),
    }));
    const r = decodeOleColumn(w.input);
    expect(r.value).toBeNull();
    expect(codesOf(r)).toEqual(['MDB_ROW_BOUNDS_INVALID']);
    expect(r.diagnostics[0]?.offset).toBe(w.offset);
    expect(r.diagnostics[0]?.found).toBe('7 bytes');
  });

  it('absent byte range gives null and MDB_ROW_BOUNDS_INVALID at the page start', () => {
    const w = world('JET4', encoded('inline', pattern(4)));
    const r = decodeOleColumn({ ...w.input, data: null });
    expect(r.value).toBeNull();
    expect(codesOf(r)).toEqual(['MDB_ROW_BOUNDS_INVALID']);
    expect(r.diagnostics[0]?.offset).toBe(4096);
  });

  it('empty column area is null with no diagnostic', () => {
    const w = world('JET4', encoded('inline', pattern(4)));
    const r = decodeOleColumn({ ...w.input, data: { start: DATA_START, end: DATA_START } });
    expect(r.value).toBeNull();
    expect(r.diagnostics).toEqual([]);
  });
});

describe('makeMemoDecoder', () => {
  const header = { engine: 'JET4' as const, codepage: 0 };
  const decode = makeMemoDecoder(header);

  function textOf(r: ColumnDecodeResult): string {
    if (typeof r.value !== 'string') return expect.fail('the value must be a string');
    return r.value;
  }

  it('zero-length inline MEMO is the empty string', () => {
    const w = world('JET4', encoded('inline', new Uint8Array(0)));
    const r = decode(w.input);
    expect(r.value).toBe('');
    expect(r.diagnostics).toEqual([]);
  });

  it('zero-length chained MEMO with no pointer is the empty string', () => {
    const w = world('JET4', encoded('chained', new Uint8Array(0)));
    const r = decode(w.input);
    expect(r.value).toBe('');
    expect(r.diagnostics).toEqual([]);
  });

  it('inline Jet4 MEMO is UCS-2LE text', () => {
    const w = world('JET4', encoded('inline', utf16le('Invoice 2001')));
    expect(textOf(decode(w.input))).toBe('Invoice 2001');
  });

  it('chained Jet4 MEMO is decoded after assembly', () => {
    const text = 'Ledger note. '.repeat(200);
    const w = world('JET4', encoded('chained', utf16le(text), { chunkSizes: [1500] }));
    const r = decode(w.input);
    expect(textOf(r)).toBe(text);
    expect(r.diagnostics).toEqual([]);
  });

  it('chunk boundary inside a UCS-2 code unit does not split the character', () => {
    const w = world('JET4', encoded('chained', utf16le('abcdef'), { chunkSizes: [3] }));
    expect(textOf(decode(w.input))).toBe('abcdef');
  });

  it('compressed marker split across chunks is recognised on the assembled bytes', () => {
    const body = Array.from('Hello, memo', (c) => c.charCodeAt(0));
    const bytes = Uint8Array.from([0xff, 0xfe, ...body]);
    // The first chunk holds only 0xFF. A per-chunk check would not see the 0xFF 0xFE pair.
    const w = world('JET4', encoded('chained', bytes, { chunkSizes: [1, 4, 4] }));
    const r = decode(w.input);
    expect(textOf(r)).toBe('Hello, memo');
    expect(r.diagnostics).toEqual([]);
  });

  it('compressed text assembled across pages decodes to the full string', () => {
    const text = 'compressed '.repeat(300);
    const bytes = Uint8Array.from([0xff, 0xfe, ...Array.from(text, (c) => c.charCodeAt(0))]);
    const w = world('JET4', encoded('chained', bytes, { chunkSizes: [1, 1500] }));
    expect(textOf(decode(w.input))).toBe(text);
  });

  it('truncated compressed MEMO keeps the decoded prefix and reports the truncation', () => {
    const bytes = Uint8Array.from([0xff, 0xfe, ...Array.from('partial', (c) => c.charCodeAt(0))]);
    const w = world('JET4', encoded('chained', bytes, { chunkSizes: [1, 3], declaredLength: 40 }));
    const r = decode(w.input);
    expect(textOf(r)).toBe('partial');
    expect(codesOf(r)).toEqual(['MDB_LONG_VALUE_TRUNCATED']);
    expect(r.diagnostics[0]?.offset).toBe(w.offset);
    expect(r.diagnostics[0]?.expected).toBe('40 bytes');
    expect(r.diagnostics[0]?.found).toBe('9 bytes');
  });

  it('Jet3 MEMO decodes through the database codepage', () => {
    const jet3 = makeMemoDecoder({ engine: 'JET3', codepage: 1252 });
    const w = world(
      'JET3',
      encoded('chained', Uint8Array.from([0x63, 0x61, 0x66, 0xe9]), { chunkSizes: [2] }),
    );
    const r = jet3(w.input);
    expect(textOf(r)).toBe('caf\u00e9');
  });

  it('tag 0b11 MEMO gives null and MDB_ROW_BOUNDS_INVALID', () => {
    const w = world('JET4', () => ({
      header: encodeLongValueHeader(0xc0, 4),
      inlineTail: new Uint8Array(4),
    }));
    const r = decode(w.input);
    expect(r.value).toBeNull();
    expect(codesOf(r)).toEqual(['MDB_ROW_BOUNDS_INVALID']);
  });
});
