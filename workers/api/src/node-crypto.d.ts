// The one part of Node's crypto used here (nodejs_compat). Web Crypto has no MD5 outside Workers, where the tests run.
declare module 'node:crypto' {
  export function createHash(algorithm: 'md5'): { update(data: string | Uint8Array): { digest(encoding: 'hex'): string } };
}
