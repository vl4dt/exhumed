import { ENGINE_NAME_LENGTH, ENGINE_NAME_OFFSET } from './access/header.js';

export type InputFormat = 'ACCESS' | 'DBF';

const JET_NAME = 'Standard Jet DB';
const ACE_NAME = 'Standard ACE DB';

function matchesAt(bytes: Uint8Array, name: string): boolean {
  for (let i = 0; i < name.length; i++) {
    if (bytes[ENGINE_NAME_OFFSET + i] !== name.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Classifies raw file bytes as Access or DBF by comparing bytes 0x04-0x12 (15 bytes)
 * against the two known Access engine-name strings ("Standard Jet DB",
 * "Standard ACE DB"). Anything else, including a buffer too short to hold that
 * field, is DBF; exhumeDbf's own header diagnostics describe why a non-DBF, non-Access
 * buffer cannot be read. Pure; never throws; does not modify its input.
 */
export function classifyInput(bytes: Uint8Array): InputFormat {
  if (bytes.length < ENGINE_NAME_OFFSET + ENGINE_NAME_LENGTH) return 'DBF';
  return matchesAt(bytes, JET_NAME) || matchesAt(bytes, ACE_NAME) ? 'ACCESS' : 'DBF';
}
