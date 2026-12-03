/**
 * SHA-256 per FIPS 180-4. Words are 32-bit values held in `number` and
 * truncated with `>>> 0` after every addition and rotation. No BigInt, no
 * `crypto` global, no `node:*`, no `Buffer`, no `TextEncoder`.
 */

export interface Sha256 {
  update(chunk: Uint8Array): void;
  /** 64 lowercase hex characters. Repeated calls return the same digest. */
  digestHex(): string;
}

const K: readonly number[] = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const TWO_32 = 4294967296;

function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

class Sha256State implements Sha256 {
  private readonly h = new Uint32Array(8);
  private readonly w = new Uint32Array(64);
  private readonly scratch = new Uint8Array(64);
  private filled = 0;
  private lenLo = 0;
  private lenHi = 0;
  private digest: string | null = null;

  constructor() {
    this.h.set([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
      0x5be0cd19,
    ]);
  }

  update(chunk: Uint8Array): void {
    if (this.digest !== null) return;
    const n = chunk.length;
    if (n === 0) return;

    // 64-bit bit-length counter as two 32-bit halves. n * 8 is exact below 2^53.
    const total = this.lenLo + n * 8;
    this.lenLo = total >>> 0;
    this.lenHi = (this.lenHi + Math.floor(total / TWO_32)) >>> 0;

    let pos = 0;
    if (this.filled > 0) {
      const take = Math.min(64 - this.filled, n);
      this.scratch.set(chunk.subarray(0, take), this.filled);
      this.filled += take;
      pos = take;
      if (this.filled < 64) return;
      this.compress(this.scratch, 0);
      this.filled = 0;
    }

    if (pos + 64 <= n) {
      while (pos + 64 <= n) {
        this.compress(chunk, pos);
        pos += 64;
      }
    }

    if (pos < n) {
      this.scratch.set(chunk.subarray(pos), 0);
      this.filled = n - pos;
    }
  }

  digestHex(): string {
    if (this.digest !== null) return this.digest;

    const lenHi = this.lenHi;
    const lenLo = this.lenLo;

    this.scratch[this.filled] = 0x80;
    this.filled += 1;
    if (this.filled > 56) {
      this.scratch.fill(0, this.filled, 64);
      this.compress(this.scratch, 0);
      this.filled = 0;
    }
    this.scratch.fill(0, this.filled, 56);
    for (let i = 0; i < 4; i += 1) {
      this.scratch[56 + i] = (lenHi >>> (24 - 8 * i)) & 0xff;
      this.scratch[60 + i] = (lenLo >>> (24 - 8 * i)) & 0xff;
    }
    this.compress(this.scratch, 0);

    let out = '';
    for (let i = 0; i < 8; i += 1) {
      const word = this.h[i] ?? 0;
      out += (word >>> 0).toString(16).padStart(8, '0');
    }
    this.digest = out;
    return out;
  }

  private compress(bytes: Uint8Array, offset: number): void {
    const w = this.w;
    const h = this.h;
    for (let i = 0; i < 16; i += 1) {
      const o = offset + i * 4;
      w[i] =
        (((bytes[o] ?? 0) << 24) |
          ((bytes[o + 1] ?? 0) << 16) |
          ((bytes[o + 2] ?? 0) << 8) |
          (bytes[o + 3] ?? 0)) >>>
        0;
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = (rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)) >>> 0;
      const s1 = (rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10)) >>> 0;
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = h[0] ?? 0;
    let b = h[1] ?? 0;
    let c = h[2] ?? 0;
    let d = h[3] ?? 0;
    let e = h[4] ?? 0;
    let f = h[5] ?? 0;
    let g = h[6] ?? 0;
    let hh = h[7] ?? 0;

    for (let i = 0; i < 64; i += 1) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (hh + S1 + ch + (K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    h[0] = ((h[0] ?? 0) + a) >>> 0;
    h[1] = ((h[1] ?? 0) + b) >>> 0;
    h[2] = ((h[2] ?? 0) + c) >>> 0;
    h[3] = ((h[3] ?? 0) + d) >>> 0;
    h[4] = ((h[4] ?? 0) + e) >>> 0;
    h[5] = ((h[5] ?? 0) + f) >>> 0;
    h[6] = ((h[6] ?? 0) + g) >>> 0;
    h[7] = ((h[7] ?? 0) + hh) >>> 0;
  }
}

export function createSha256(): Sha256 {
  return new Sha256State();
}

export function sha256Hex(bytes: Uint8Array): string {
  const hasher = createSha256();
  hasher.update(bytes);
  return hasher.digestHex();
}
