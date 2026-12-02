// Stable JSON text for a parse result. Byte arrays and the numbers JSON cannot carry are written
// as tagged objects so the golden text loses nothing. Key order is the order the parser builds.

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += (b < 16 ? '0' : '') + b.toString(16);
  return out;
}

function replacer(_key: string, value: unknown): unknown {
  if (value instanceof Uint8Array) return { $bytes: toHex(value) };
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return { $number: 'NaN' };
    if (value === Infinity) return { $number: 'Infinity' };
    if (value === -Infinity) return { $number: '-Infinity' };
    if (Object.is(value, -0)) return { $number: '-0' };
  }
  if (typeof value === 'bigint') return { $bigint: value.toString() };
  return value;
}

export function serializeGolden(result: unknown): string {
  return JSON.stringify(result, replacer, 2) + '\n';
}
