// Minimal typing for the one node:crypto call the oracle makes. @types/node is not an allowed
// dependency, so the module is declared here, narrowly.
declare module 'node:crypto' {
  interface Hash {
    update(data: Uint8Array): Hash;
    digest(encoding: 'hex'): string;
  }
  export function createHash(algorithm: 'sha256'): Hash;
}
