// The part of http_ece (web-push's own encryption library) the tests use: decrypting a push as the
// browser would (RFC 8291, aes128gcm).
declare module 'http_ece' {
  import type { ECDH } from 'node:crypto';

  const ece: {
    decrypt(
      buffer: Buffer,
      params: { version: 'aes128gcm'; privateKey: ECDH; authSecret: Buffer },
    ): Buffer;
  };
  export default ece;
}
