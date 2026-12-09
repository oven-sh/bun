# Cryptography in Dough

**This is an experiment, not production cryptography.** Nobody has audited it. Do not protect anything with it.

It is all Dough, with the vectors and secrets of `LANGUAGE.md`.

| | |
| --- | --- |
| digests | MD4, MD5, RIPEMD-160, SHA-1, SHA-2, SHA-3, SHAKE, BLAKE2; HMAC, HKDF, PBKDF2, scrypt, Argon2, bcrypt |
| ciphers | AES (ECB, CBC, CTR, OFB, CFB, GCM, key wrap), ChaCha20-Poly1305, DES and 3DES, RC2, RC4, Blowfish |
| keys | X25519, Ed25519, ECDH and ECDSA on P-224 to P-521, RSA (PKCS #1 v1.5, PSS, OAEP, generation), finite fields, ML-KEM-768 and 1024, ML-DSA-44, 65 and 87 |
| X.509 | DER, PEM, PKCS #1, #8 and #12, SEC 1, certificates, revocation lists, chains, name constraints, policies, host names |
| TLS | 1.0 to 1.3, both sides, tickets, X25519MLKEM768, ALPN, SNI, client certificates, exporters, renegotiation as a client, early data for QUIC; `tls.ts` is the interface |

Not there: OCSP, early data over TCP, external pre-shared keys. On arm64 it has only run in an emulator, and its machine code has not been looked at for leaks.

## Where it comes from

- The algorithms, their constants and the protocols: the standards that the first line of each file names (FIPS, SP 800, SEC, RFCs).
- What makes them fast: published methods. Among them are Montgomery's form with products of 52 bits (Gueron, Krasnov, Drucker), division steps (Bernstein, Yang),
  GHASH by way of POLYVAL (RFC 8452), the reductions in the code of Kyber and Dilithium, and the Explicit-Formulas Database. Other implementations use the same, and passages may be alike.
- What is accepted, the order in which it is refused, and the names and texts of errors, suites and fields: those of BoringSSL and OpenSSL, as Bun shows them or has them in its own source.
- `roots.txt`: the certificates that Bun trusts, which are those of Mozilla's `certdata.txt` (MPL-2.0). The keys that `chain.ts` blocks are those of Bun and Node.

## What the checker proves, and what it does not

It proves that no access is out of bounds or dangling (or leaves a check that traps), that no instruction is reached without a test for it, that the parsers of DER end
and do not trap, that nothing which a peer sends escapes as an exception, and that in the source no branch, index, division or trap depends on a secret.

It does not prove:

- That the results are right. Bounds of limbs, reductions, formulas and the state machines of TLS are only tested.
- That a `declassify` is harmless. Each is a decision. Besides results, these are given away: indices of scrypt, Argon2d and Argon2id (by their design), which candidates
  for primes, nonces and signatures of ML-DSA are rejected, all that RC2, RC4, Blowfish and bcrypt do, how often 2 divides p - 1, tags and lengths in the DER of private
  keys, whether padding was right (`node:crypto` tells), and sessions, exported keys and the key log when JavaScript asks for them.
- That the C compiler keeps masks. It is kept from seeing through them by `mask32`, `mask64` and `opaque`, but nothing forces those on a mask that is computed otherwise.
- That a table is read whole. A C compiler may put the load under a mask register, and a processor may leave out what the mask does. `bun/cc` does not do that, clang 23 does.
- That instructions take the same time for all operands, or anything about speculation, power and faults (other than the check of RSA results).
- That nothing is left behind. Registers and the stack are not wiped, nor the heap of an isolate that is terminated. What an object owns is wiped when it is collected,
  which a stale word on the stack can put off; and the collector compares such words, secret or not, with the bounds of the heap. Text in PEM and keys that JavaScript holds are not secrets for the checker.

Open: some kilobytes of the stack hold what an operation with a key has left; what is left over from opening an encrypted key is not wiped;
buffers that are used again hold old bytes until they are overwritten; a pipe as `SSL_CERT_FILE` blocks the loop.

Trusted: the compiler after its verifier, `nucleus/simd.h`, `getrandom`, the C compiler and the CPU.
