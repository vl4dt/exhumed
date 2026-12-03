import { makeDiag } from '../bytes/diag.js';
import type { Source } from '../bytes/source.js';
import type { DiagnosticCode } from '../codes.js';
import type { Diagnostic } from '../result.js';
import type { DatabaseHeader } from './header.js';
import { DATABASE_KEY_OFFSET, OFFICE_DESCRIPTOR_OFFSET } from './header.js';

// Encryption detection (R3). Detection only: no key is derived, no password is read or tried,
// and no page is decrypted. The function reads two fields that parseDatabaseDefinitionPage
// already produced and never touches `src` beyond building the diagnostic.

/** Codes this module raises. Registered in codes.ts by task 22.1. */
type EncryptionCode = 'MDB_DATABASE_ENCRYPTED';

// codes.ts does not yet list the MDB_ codes, and makeDiag takes the registry's code type.
// Same bridge as header.ts. Remove the cast once task 22.1 registers the code above.
function code(c: EncryptionCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

export interface EncryptionCheck {
  encrypted: boolean;
  /** Non-null exactly when `encrypted` is true. */
  refusalDiagnostic: Diagnostic | null;
}

const REFUSAL_NOTE =
  'The file is encrypted. This program does not attempt to decrypt it or to guess a password. ' +
  'No data was read from it.';

function hex8(n: number): string {
  // `>>> 0` keeps the value an unsigned 32-bit integer before formatting.
  const digits = (n >>> 0).toString(16).toUpperCase();
  return '0x' + '00000000'.slice(digits.length) + digits;
}

function refuse(src: Source, offset: number, expected: string, found: string): EncryptionCheck {
  const base = makeDiag(src, code('MDB_DATABASE_ENCRYPTED'), offset, expected, found);
  // R3.4: the message states in plain words that the file is encrypted and was not read.
  const refusalDiagnostic: Diagnostic = {
    ...base,
    message: `${base.code}: ${REFUSAL_NOTE} Expected ${base.expected}, found ${base.found}, at offset ${base.offset}.`,
  };
  return { encrypted: true, refusalDiagnostic };
}

export function detectEncryption(src: Source, header: DatabaseHeader): EncryptionCheck {
  // R3.1: a non-zero database key refuses the file for every engine, including ACE_* and
  // UNKNOWN. Jackcess DefaultCodecProvider treats a non-zero key at 0x3E as encrypted for both
  // the Jet and Office codecs.
  if (header.databaseKey !== 0) {
    return refuse(
      src,
      DATABASE_KEY_OFFSET,
      'the 4-byte database key to be zero',
      hex8(header.databaseKey),
    );
  }

  // R3.2: additionally, Ace Office encryption is signalled by a non-empty descriptor at 0x299. Only the
  // 2-byte length is consulted. The descriptor itself is never read.
  if (header.engine.startsWith('ACE_')) {
    const n = header.officeEncryptionDescriptorLength;
    if (n !== null && n > 0) {
      return refuse(
        src,
        OFFICE_DESCRIPTOR_OFFSET,
        'no Office encryption descriptor',
        `an encryption descriptor of ${n} bytes`,
      );
    }
  }

  // R3.3.
  return { encrypted: false, refusalDiagnostic: null };
}
