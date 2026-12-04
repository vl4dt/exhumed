// Turns any thrown value into text for the technical-detail element (requirement 17.7).
// Total: it never throws, whatever the value or its accessors do.
import { strings } from '../strings.js';

const LINE_BREAK = String.fromCharCode(10);

function readString(value: object, key: string): string | null {
  try {
    const found: unknown = (value as Record<string, unknown>)[key];
    return typeof found === 'string' ? found : null;
  } catch {
    return null;
  }
}

/**
 * The message and stack of an Error-like value, joined by a line break. String(value) for
 * anything else. A fixed sentence when the value cannot be converted.
 */
export function describeThrown(value: unknown): string {
  try {
    if (typeof value === 'object' && value !== null) {
      const message = readString(value, 'message');
      if (message !== null) {
        const stack = readString(value, 'stack');
        return stack === null || stack === '' ? message : [message, stack].join(LINE_BREAK);
      }
    }
    return String(value);
  } catch {
    return strings.errors.unknownReason;
  }
}

/** The `name` of a thrown value when it is a string, else the empty string. */
export function thrownName(value: unknown): string {
  return typeof value === 'object' && value !== null ? (readString(value, 'name') ?? '') : '';
}

/**
 * Short reason for a thrown value: its string `message`, else String(value), else the fixed
 * sentence when conversion throws.
 */
export function thrownReason(value: unknown): string {
  try {
    if (typeof value === 'object' && value !== null) {
      const message = readString(value, 'message');
      if (message !== null) return message;
    }
    return String(value);
  } catch {
    return strings.errors.unknownReason;
  }
}
