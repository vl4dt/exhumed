// Corpus runner for Access files with empty deleted slots in the system catalog (spec
// deleted-slot-attribution). Entries are hex JSON modules, see README.md. Each one runs the same
// checks as the property in test/report/catalog-deleted-slot.property.test.ts.
import { describe, expect, it } from 'vitest';
import { checkCatalogSlots } from '../report/catalog-deleted-slot-checks.js';
import catalogAndTable from './access-catalog-and-table-empty-slot-jet3.hex.json';
import catalogOnly from './access-catalog-empty-slot-jet3.hex.json';

interface AccessCorpusEntry {
  note: string;
  access: string;
  /** Empty deleted slots written into each user table, in table order. */
  tableSlots: number[];
}

const entries: ReadonlyArray<readonly [string, AccessCorpusEntry]> = [
  ['access-catalog-and-table-empty-slot-jet3', catalogAndTable],
  ['access-catalog-empty-slot-jet3', catalogOnly],
];

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

describe('access corpus: catalog empty deleted slots', () => {
  describe.each(entries)('%s', (_name, entry) => {
    it('has a one-line note', () => {
      expect(entry.note.length).toBeGreaterThan(0);
      expect(entry.note).not.toContain('\n');
    });

    it('lists the catalog code at file level and keeps table codes in their tables', () => {
      checkCatalogSlots(fromHex(entry.access), entry.tableSlots);
    });
  });
});
