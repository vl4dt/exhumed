import type { Codepage } from './decode.js';

export interface DriverMapping {
  codepage: Codepage;
  status: 'mapped' | 'absent' | 'unsupported';
}

/** Language driver byte (header offset 29) to codepage. */
export function codepageForDriver(byte: number): DriverMapping {
  switch (byte) {
    case 0x01:
      return { codepage: 'CP437', status: 'mapped' };
    case 0x02:
      return { codepage: 'CP850', status: 'mapped' };
    case 0x03:
      return { codepage: 'CP1252', status: 'mapped' };
    case 0x64:
      return { codepage: 'CP852', status: 'mapped' };
    case 0x65:
      return { codepage: 'CP866', status: 'mapped' };
    case 0x00:
      return { codepage: 'CP1252', status: 'absent' };
    default:
      return { codepage: 'CP1252', status: 'unsupported' };
  }
}
