// Setup for the jsdom test project. Under vitest's jsdom environment, `TextEncoder` comes from
// the jsdom window, so `encode` returns a Uint8Array of that window's realm, while the global
// `Uint8Array` is Node's. `instanceof Uint8Array` is then false and `toEqual` between equal
// bytes fails. A browser page has one realm, so this setup copies the result into the global
// realm's Uint8Array. Byte values are unchanged.
const Native = globalThis.TextEncoder;

class SameRealmTextEncoder extends Native {
  override encode(input?: string): Uint8Array<ArrayBuffer> {
    const encoded = super.encode(input);
    const out = new Uint8Array(encoded.length);
    out.set(encoded);
    return out;
  }
}

globalThis.TextEncoder = SameRealmTextEncoder;
