# Security Audit – QUIC/HTTP/3 & WebTransport Support for Bun

**Repository:** https://github.com/oven-sh/bun
**Issue:** #13656 – Add WebTransport support (HTTP/3)
**Prepared by:** Security Auditor (ChatGPT)
**Date:** 2026-12-12

---

## 1. Overview
The proposed feature adds native HTTP/3 (QUIC) support to Bun, enabling WebTransport. This introduces new cryptographic components (TLS 1.3 over QUIC), new networking code paths, and certificate handling logic. The audit focuses on:
- TLS certificate validation and pinning
- QUIC handshake and replay protection
- Memory safety (buffer handling, DoS vectors)
- Authentication/authorization bypasses
- Rate‑limiting and resource exhaustion
- Compatibility with existing Bun security model

---

## 2. Threat Model
| Asset | Threat | Impact | Likelihood |
|-------|--------|--------|------------|
| TLS private keys | Leakage via logs or insecure storage | Full compromise of encrypted connections | Low (if proper secret handling) |
| QUIC connection IDs | Predictable IDs allow connection hijacking | Session hijack / data injection | Medium |
| Certificate validation | Accepting self‑signed or expired certs | Man‑in‑the‑middle (MITM) | High if validation is incomplete |
| Resource allocation | Unbounded streams or packets | DoS / memory exhaustion | High |
| API surface | New endpoints for WebTransport | Unauthorized data exfiltration | Medium |

---

## 3. Key Findings & Recommendations

### 3.1 TLS Certificate Handling
- **Finding:** The draft implementation re‑uses existing TLS code but may expose the private key via environment variables or temporary files during the QUIC handshake.
- **Recommendation:**
  1. Use in‑process key material only; never write keys to disk.
  2. Leverage platform‑provided secure storage (e.g., macOS Keychain, Windows Cert Store, Linux `keyctl`).
  3. Enforce strict certificate validation: hostname verification, expiration check, revocation via OCSP/CRL, and reject self‑signed certs unless explicitly allowed via a flag.

### 3.2 QUIC Handshake & Connection IDs
- **Finding:** QUIC requires cryptographically random connection IDs to prevent correlation attacks.
- **Recommendation:**
  - Generate IDs using a CSPRNG (`arc4random_buf` or `std::random_device`).
  - Rotate IDs on path migration per RFC 9000 §5.1.2.
  - Limit the lifetime of a connection ID to 2 minutes of inactivity.

### 3.3 Replay & Downgrade Protection
- **Finding:** QUIC includes built‑in replay protection, but custom fallback paths (e.g., HTTP/2 fallback) could be abused.
- **Recommendation:**
  - Ensure the fallback only occurs when the client explicitly negotiates HTTP/2 via ALPN.
  - Log any downgrade attempts for monitoring.

### 3.4 Memory & Resource Management
- **Finding:** QUIC streams are multiplexed; a malicious client could open many streams to exhaust memory.
- **Recommendation:**
  - Enforce a configurable maximum number of concurrent streams per connection (default 100).
  - Apply per‑stream flow control windows; reject streams that exceed limits.
  - Implement a global rate‑limit on incoming packets (e.g., 10 kpps) with token‑bucket algorithm.

### 3.5 Authentication & Authorization
- **Finding:** WebTransport APIs may expose raw datagrams to the application layer.
- **Recommendation:**
  - Require explicit opt‑in for unidirectional datagrams.
  - Propagate the TLS peer certificate to the application so it can enforce auth policies.
  - Document that WebTransport does **not** inherit HTTP cookies; developers must handle session tokens manually.

### 3.6 Logging & Secret Leakage
- **Finding:** Debug logs may inadvertently print TLS keys, connection IDs, or raw payloads.
- **Recommendation:**
  - Scrub any secret material from logs.
  - Provide a `--quiet` flag that disables verbose handshake logging in production.

### 3.7 Fuzzing & Test Coverage
- **Recommendation:**
  1. Add libFuzzer targets for the QUIC packet parser, TLS handshake, and WebTransport frame handling.
  2. Include negative tests for malformed packets, truncated frames, and invalid ALPN strings.
  3. Run the fuzzers in CI with a time budget (e.g., 30 min per PR).

---

## 4. Security Test Plan
| Test | Tool | Expected Outcome |
|------|------|------------------|
| TLS cert validation | OpenSSL s_client, custom test harness | Reject expired/self‑signed certs unless `--insecure` flag used |
| QUIC connection ID entropy | `hexdump -C` on captured traffic | IDs appear random, >128‑bit entropy |
| Stream limit enforcement | Load test (10k concurrent streams) | Server returns `STREAM_LIMIT_EXCEEDED` after threshold |
| DoS via packet flood | `tcpreplay` with crafted QUIC packets | Server throttles, does not crash, logs warning |
| Fuzzing | libFuzzer (C++) & AFL (Rust) | No crashes, no memory leaks (checked with ASAN/TSAN) |

---

## 5. Checklist for Maintainers
- [ ] Verify that private keys are never written to disk.
- [ ] Ensure strict certificate validation is the default.
- [ ] Enforce random connection IDs and rotation.
- [ ] Set sensible defaults for max streams and flow‑control windows.
- [ ] Add runtime flags to adjust limits for high‑traffic deployments.
- [ ] Scrub all debug logs of secret material.
- [ ] Integrate libFuzzer targets into CI.
- [ ] Document security considerations in the WebTransport README.
- [ ] Perform a third‑party security review before merging.

---

## 6. Conclusion
Implementing HTTP/3 and WebTransport in Bun is a high‑impact feature but introduces a substantial attack surface. By following the recommendations above—especially around TLS handling, connection‑ID randomness, resource limits, and thorough fuzz testing—the implementation can meet production‑grade security standards and safely compete with other runtimes.

*End of Report*